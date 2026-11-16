import helperResponse from '../../../utils/helperResponse.js';
const { errorResponse, successResponse } = helperResponse;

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

/**
 * Operaciones de edición del MVP (contrato de CappTour, no del proveedor).
 * Solo incluye capacidades del MVP con Bria como proveedor único.
 */
const EDIT_OPERATION = {
  REMOVE_OBJECT: 'remove_object',
  LOCALIZED_EDIT: 'localized_edit',
  RELIGHTING: 'relighting',
  ADD_OBJECT: 'add_object',
};

const VALID_OPERATIONS = Object.values(EDIT_OPERATION);

/**
 * Controlador de edición de imágenes.
 * Orquestra la petición HTTP: recibe archivo, valida parámetros, llama al servicio
 * y devuelve el resultado de forma temporal (sin persistir en CappTour).
 * No conoce Bria ni sus parámetros; solo opera con conceptos de CappTour.
 */
class ImageEditingController {
  constructor(
    briaEraserService,
    briaFibo2Service,
    briaRelightService,
    briaAddObjectService
  ) {
    this._briaEraserService = briaEraserService;
    this._briaFibo2Service = briaFibo2Service;
    this._briaRelightService = briaRelightService;
    this._briaAddObjectService = briaAddObjectService;
  }

  /**
   * POST /api/image-editing/edit
   * Body multipart/form-data:
   *   - image (archivo, requerido)
   *   - operation (string, requerido)
   *   - mask (archivo, requerido para remove_object y localized_edit)
   *   - prompt (string, requerido para localized_edit y add_object)
   */
  async edit(req, res) {
    try {
      // upload.fields expone los archivos en req.files (objeto con arrays), no en req.file.
      const imageFile = req.files && req.files.image ? req.files.image[0] : undefined;
      if (!imageFile) {
        return res.status(400).json({
          status: 'fail',
          message: 'Imagen requerida',
        });
      }

      const { operation, prompt, lightType, lightDirection } = req.body;

      if (!VALID_OPERATIONS.includes(operation)) {
        return res.status(400).json({
          status: 'fail',
          message: 'Operación no válida',
        });
      }

      // Validar parámetros obligatorios por operación.
      if (operation === EDIT_OPERATION.REMOVE_OBJECT) {
        const maskFile = req.files && req.files.mask ? req.files.mask[0] : undefined;
        if (!maskFile) {
          return res.status(400).json({
            status: 'fail',
            message: 'mask es obligatorio para eliminación de objetos',
          });
        }
      }

      if (operation === EDIT_OPERATION.LOCALIZED_EDIT) {
        const maskFile = req.files && req.files.mask ? req.files.mask[0] : undefined;
        if (!maskFile) {
          return res.status(400).json({
            status: 'fail',
            message: 'mask es obligatorio para edición localizada',
          });
        }
        if (!prompt || prompt.trim() === '') {
          return res.status(400).json({
            status: 'fail',
            message: 'prompt es obligatorio para edición localizada',
          });
        }
      }

      if (operation === EDIT_OPERATION.ADD_OBJECT) {
        if (!prompt || prompt.trim() === '') {
          return res.status(400).json({
            status: 'fail',
            message: 'prompt es obligatorio para agregar objeto',
          });
        }
      }

      if (operation === EDIT_OPERATION.RELIGHTING) {
        if (!lightType || lightType.trim() === '') {
          return res.status(400).json({
            status: 'fail',
            message: 'lightType es obligatorio para transformación de iluminación',
          });
        }
        if (!BRIA_LIGHT_TYPES.includes(lightType.trim())) {
          return res.status(400).json({
            status: 'fail',
            message: `lightType "${lightType}" no es válido. Valores permitidos: ${BRIA_LIGHT_TYPES.join(', ')}`,
          });
        }
        if (lightDirection && lightDirection.trim() !== '' && !BRIA_LIGHT_DIRECTIONS.includes(lightDirection.trim())) {
          return res.status(400).json({
            status: 'fail',
            message: `lightDirection "${lightDirection}" no es válido. Valores permitidos: ${BRIA_LIGHT_DIRECTIONS.join(', ')}`,
          });
        }
      }

      let maskBuffer = null;
      let maskMimeType = null;
      if (req.files && req.files.mask) {
        const maskFile = req.files.mask[0];
        maskBuffer = maskFile.buffer;
        maskMimeType = maskFile.mimetype;
      }

      // Seleccionar el servicio correcto según la operación
      const service =
        operation === EDIT_OPERATION.REMOVE_OBJECT
          ? this._briaEraserService
          : operation === EDIT_OPERATION.LOCALIZED_EDIT
            ? this._briaFibo2Service
            : operation === EDIT_OPERATION.RELIGHTING
              ? this._briaRelightService
              : this._briaAddObjectService;

      const resultBuffer = await service.edit({
        imageBuffer: imageFile.buffer,
        mimeType: imageFile.mimetype,
        operation,
        maskBuffer,
        maskMimeType,
        prompt,
        lightType,
        lightDirection,
      });

      // Devolver el resultado de forma temporal al cliente para que lo guarde
      // localmente. No se persiste en storage de CappTour.
      return successResponse(
        res,
        { result: resultBuffer.toString('base64'), mimeType: 'image/png' },
        'Imagen editada correctamente',
        0
      );
    } catch (error) {
      return errorResponse(res, error);
    }
  }
}

export default ImageEditingController;
