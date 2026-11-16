/**
 * Adaptador de Bria Fibo 2 Image Edit para la capa de edición de CappTour.
 *
 * Implementa ImageEditingAdapter, traduciendo las operaciones de CappTour
 * a la API de Bria Fibo 2.
 *
 * Endpoint oficial: POST https://engine.prod.bria-api.com/v2/image/edit
 * La autenticación va en la cabecera `api_token` y la petición es JSON con
 * la imagen (array), máscara opcional (string Base64, mismo tamaño exacto
 * que la imagen) e instrucción de texto.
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
const BRIA_FIBO2_API_URL = `${BRIA_API_BASE}/image/edit`;

const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_TIMEOUT_MS = 120000;

class BriaFibo2Adapter extends ImageEditingAdapter {
  constructor() {
    super();
  }

  /** @returns {boolean} */
  isAvailable() {
    const apiKey = process.env.BRIA_API_TOKEN;
    return Boolean(apiKey && apiKey.trim());
  }

  /**
   * Ejecuta edición localizada mediante máscara e instrucción de texto
   * usando Fibo 2 Image Edit.
   *
   * @param {Object} params
   * @param {Buffer} params.imageBuffer - bytes de la imagen de entrada
   * @param {string} params.mimeType - MIME type de la imagen de entrada
   * @param {string} params.operation - operación de CappTour (localized_edit)
   * @param {Buffer} [params.maskBuffer] - bytes de la máscara (mismo tamaño exacto que la imagen)
   * @param {string} [params.maskMimeType] - MIME type de la máscara
   * @param {string} [params.prompt] - instrucción de texto para la edición
   * @returns {Promise<Buffer>} bytes de la imagen resultante
   * @throws {Error} si la API de Bria responde con error
   */
  async edit({
    imageBuffer,
    mimeType,
    operation,
    maskBuffer,
    maskMimeType,
    prompt,
  }) {
    const apiKey = process.env.BRIA_API_TOKEN;
    if (!apiKey || !apiKey.trim()) {
      throw new AppError('IMAGE_EDITING_UNAVAILABLE', 503);
    }

    if (!prompt || !prompt.trim()) {
      throw new AppError('prompt es obligatorio para edición localizada', 400);
    }

    const payload = {
      images: [imageBuffer.toString('base64')],
      instruction: prompt.trim(),
      sync: true,
      output_type: 'png',
    };

    if (maskBuffer) {
      payload.mask = maskBuffer.toString('base64');
    }

    const response = await fetch(BRIA_FIBO2_API_URL, {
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
        `Bria Fibo 2 API respondió ${response.status}: ${errorText}`
      );
    }

    const data = await response.json();
    const imageUrl = data.result ? data.result.image_url : undefined;
    if (!imageUrl) {
      throw new Error(
        `Respuesta inesperada de Bria Fibo 2: ${JSON.stringify(data)}`
      );
    }

    const imageResponse = await fetch(imageUrl, { method: 'GET' });
    if (!imageResponse.ok) {
      throw new Error(
        `No se pudo descargar el resultado de Bria Fibo 2 (${imageResponse.status})`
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
   * @throws {Error} si el proveedor responde con error o se agota el timeout
   */
  async _pollAndDownload(response, apiKey) {
    const data = await response.json();
    const statusUrl = data.status_url;
    const requestId = data.request_id;

    if (!statusUrl) {
      throw new Error(
        `Respuesta inesperada de Bria Fibo 2 (202): ${JSON.stringify(data)}`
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
          `Bria Fibo 2 estado falló ${pollResponse.status}: ${errorText}`
        );
      }

      const pollData = await pollResponse.json();
      const status = pollData.status || pollData.result?.status || '';

      if (status === 'COMPLETED' || status === 'completed') {
        const imageUrl = pollData.result ? pollData.result.image_url : undefined;
        if (!imageUrl) {
          throw new Error(
            `Respuesta inesperada de Bria Fibo 2 (completado): ${JSON.stringify(pollData)}`
          );
        }
        const imageResponse = await fetch(imageUrl, { method: 'GET' });
        if (!imageResponse.ok) {
          throw new Error(
            `No se pudo descargar el resultado de Bria Fibo 2 (${imageResponse.status})`
          );
        }
        return await imageResponse.buffer();
      }

      if (status === 'ERROR' || status === 'error' || status === 'FAILED' || status === 'failed') {
        throw new Error(
          `Bria Fibo 2 falló: ${JSON.stringify(pollData)}`
        );
      }

      // Esperar antes del siguiente intento
      await new Promise(resolve => setTimeout(resolve, interval));
    }

    throw new Error('Tiempo de espera agotado en Bria Fibo 2');
  }
}

export default BriaFibo2Adapter;