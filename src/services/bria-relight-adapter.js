/**
 * Adaptador de Bria Relight para la capa de edición de CappTour.
 *
 * Implementa ImageEditingAdapter, traduciendo las operaciones de CappTour
 * a la API de Bria Relight.
 *
 * Endpoint oficial: POST https://engine.prod.bria-api.com/v2/image/edit/relight
 * La autenticación va en la cabecera `api_token` y la petición es JSON con
 * la imagen y los parámetros de iluminación. La respuesta es JSON con
 * `result.image_url`; se descarga esa URL y se devuelve el buffer de la
 * imagen resultante.
 *
 * No realiza llamadas externas durante el arranque del servidor;
 * solo lo hace cuando se invoca edit() y la clave está configurada.
 * Lee BRIA_API_TOKEN desde process.env en cada ejecución de edit(),
 * nunca la almacena en el constructor.
 */

import fetch from 'node-fetch';
import AppError from '../utils/appError.js';
import { ImageEditingAdapter } from './image-editing.adapter.js';

const BRIA_API_BASE = 'https://engine.prod.bria-api.com/v2';
const BRIA_RELIGHT_API_URL = `${BRIA_API_BASE}/image/edit/relight`;

const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_TIMEOUT_MS = 120000;

/**
 * Tipos de luz soportados por Bria Relight (documentación oficial).
 * Se envía el valor tal cual al proveedor.
 */
const BRIA_LIGHT_TYPES = [
  'midday',
  'blue hour light',
  'low-angle sunlight',
  'sunrise light',
  'spotlight on subject',
  'overcast light',
  'soft overcast daylight lighting',
  'cloud-filtered lighting',
  'fog-diffused lighting',
  'side lighting',
  'moonlight lighting',
  'starlight nighttime',
  'soft bokeh lighting',
  'harsh studio lighting',
];

/**
 * Direcciones de luz soportadas por Bria Relight.
 */
const BRIA_LIGHT_DIRECTIONS = ['front', 'side', 'bottom', 'top-down'];

class BriaRelightAdapter extends ImageEditingAdapter {
  constructor() {
    super();
  }

  /** @returns {boolean} */
  isAvailable() {
    const apiKey = process.env.BRIA_API_TOKEN;
    return Boolean(apiKey && apiKey.trim());
  }

  /**
   * Ejecuta transformación de iluminación usando Bria Relight.
   *
   * @param {Object} params
   * @param {Buffer} params.imageBuffer - bytes de la imagen de entrada
   * @param {string} params.mimeType - MIME type de la imagen de entrada
   * @param {string} params.operation - operación de CappTour (relighting)
   * @param {string} params.lightType - tipo de luz (light_type) obligatorio
   * @param {string} [params.lightDirection] - dirección de luz opcional
   * @returns {Promise<Buffer>} bytes de la imagen resultante
   * @throws {Error} si la API de Bria responde con error
   */
  async edit({
    imageBuffer,
    mimeType,
    operation,
    lightType,
    lightDirection,
  }) {
    const apiKey = process.env.BRIA_API_TOKEN;
    if (!apiKey || !apiKey.trim()) {
      throw new AppError('IMAGE_EDITING_UNAVAILABLE', 503);
    }

    if (!lightType || !lightType.trim()) {
      throw new AppError('light_type es obligatorio para transformación de iluminación', 400);
    }

    // Validar que light_type sea uno de los valores soportados por Bria
    if (!BRIA_LIGHT_TYPES.includes(lightType.trim())) {
      throw new AppError(
        `light_type "${lightType}" no es válido. Valores permitidos: ${BRIA_LIGHT_TYPES.join(', ')}`,
        400
      );
    }

    // Validar light_direction cuando está presente
    if (lightDirection && lightDirection.trim() !== '' && !BRIA_LIGHT_DIRECTIONS.includes(lightDirection.trim())) {
      throw new AppError(
        `light_direction "${lightDirection}" no es válido. Valores permitidos: ${BRIA_LIGHT_DIRECTIONS.join(', ')}`,
        400
      );
    }

    const payload = {
      image: imageBuffer.toString('base64'),
      light_type: lightType.trim(),
      sync: true,
    };

    // Agregar light_direction únicamente si fue seleccionado
    if (lightDirection && lightDirection.trim() !== '') {
      payload.light_direction = lightDirection.trim();
    }

    const response = await fetch(BRIA_RELIGHT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        api_token: apiKey,
      },
      body: JSON.stringify(payload),
    });

    if (response.status === 202) {
      return await this._pollAndDownload(response, apiKey);
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `Bria Relight API respondió ${response.status}: ${errorText}`
      );
    }

    const data = await response.json();
    const imageUrl = data.result ? data.result.image_url : undefined;
    if (!imageUrl) {
      throw new Error(
        `Respuesta inesperada de Bria Relight: ${JSON.stringify(data)}`
      );
    }

    const imageResponse = await fetch(imageUrl, { method: 'GET' });
    if (!imageResponse.ok) {
      throw new Error(
        `No se pudo descargar el resultado de Bria Relight (${imageResponse.status})`
      );
    }

    return await imageResponse.buffer();
  }

  /**
   * Realiza polling contra statusUrl hasta que el proveedor devuelva
   * COMPLETED, ERROR o se agote el timeout. Luego descarga image_url.
   *
   * @param {Response} response - respuesta HTTP 202 inicial
   * @param {string} apiKey - token de autenticación de Bria
   * @returns {Promise<Buffer>} bytes de la imagen resultante
   * @throws {Error} si el proveedor responde con error o se agote el timeout
   */
  async _pollAndDownload(response, apiKey) {
    const data = await response.json();
    const statusUrl = data.status_url;
    const requestId = data.request_id;

    if (!statusUrl) {
      throw new Error(
        `Respuesta inesperada de Bria Relight (202): ${JSON.stringify(data)}`
      );
    }

    const start = Date.now();
    const interval = DEFAULT_POLL_INTERVAL_MS;
    const timeout = DEFAULT_TIMEOUT_MS;

    while (Date.now() - start < timeout) {
      const pollResponse = await fetch(statusUrl, {
        method: 'GET',
        headers: {
          api_token: apiKey,
        },
      });

      if (!pollResponse.ok) {
        const errorText = await pollResponse.text().catch(() => '');
        throw new Error(
          `Bria Relight estado falló ${pollResponse.status}: ${errorText}`
        );
      }

      const pollData = await pollResponse.json();
      const status = pollData.status || pollData.result?.status || '';

      if (status === 'COMPLETED' || status === 'completed') {
        const imageUrl = pollData.result ? pollData.result.image_url : undefined;
        if (!imageUrl) {
          throw new Error(
            `Respuesta inesperada de Bria Relight (completado): ${JSON.stringify(pollData)}`
          );
        }
        const imageResponse = await fetch(imageUrl, { method: 'GET' });
        if (!imageResponse.ok) {
          throw new Error(
            `No se pudo descargar el resultado de Bria Relight (${imageResponse.status})`
          );
        }
        return await imageResponse.buffer();
      }

      if (status === 'ERROR' || status === 'error' || status === 'FAILED' || status === 'failed') {
        throw new Error(
          `Bria Relight falló: ${JSON.stringify(pollData)}`
        );
      }

      // Esperar antes del siguiente intento
      await new Promise(resolve => setTimeout(resolve, interval));
    }

    throw new Error('Tiempo de espera agotado en Bria Relight');
  }
}

export default BriaRelightAdapter;
