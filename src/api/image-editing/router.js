import express from 'express';
import multer from 'multer';
import authMiddleware from '../../middleware/auth.js';
import ImageEditingService from '../../services/image-editing.service.js';
import BriaEraserAdapter from '../../services/bria-erasure.adapter.js';
import BriaFibo2Adapter from '../../services/bria-fibo2-adapter.js';
import BriaRelightAdapter from '../../services/bria-relight-adapter.js';
import BriaAddObjectAdapter from '../../services/bria-add-object-adapter.js';
import ImageEditingController from './controllers/image-editing.controller.js';

const router = express.Router();

// Límites razonables: 10 MB por archivo y solo tipos de imagen permitidos.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
  },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Tipo de archivo no permitido: ' + file.mimetype));
    }
    cb(null, true);
  },
});

// Instanciar adaptadores y servicios. Todos usan Bria como proveedor único.
// El servicio de eliminación de objetos usa BriaEraserAdapter.
// El servicio de edición localizada usa BriaFibo2Adapter.
// El servicio de transformación de iluminación usa BriaRelightAdapter.
// El servicio de agregado de objetos usa BriaAddObjectAdapter.
const briaEraserAdapter = new BriaEraserAdapter();
const briaFibo2Adapter = new BriaFibo2Adapter();
const briaRelightAdapter = new BriaRelightAdapter();
const briaAddObjectAdapter = new BriaAddObjectAdapter();

const briaEraserService = new ImageEditingService(briaEraserAdapter);
const briaFibo2Service = new ImageEditingService(briaFibo2Adapter);
const briaRelightService = new ImageEditingService(briaRelightAdapter);
const briaAddObjectService = new ImageEditingService(briaAddObjectAdapter);
const imageEditingController = new ImageEditingController(
  briaEraserService,
  briaFibo2Service,
  briaRelightService,
  briaAddObjectService
);

/**
 * POST /api/image-editing/edit
 * Operación de edición de imágenes para la demo de inversión.
 * Requiere autenticación JWT.
 * Sin PHOTOROOM_API_KEY configurada, las operaciones de PhotoRoom responden 503.
 * Sin BRIA_API_TOKEN configurada, la operación remove_object responde 503.
 */
router.post(
  '/edit',
  authMiddleware,
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'backgroundAsset', maxCount: 1 },
    { name: 'mask', maxCount: 1 },
  ]),
  (req, res) => {
    imageEditingController.edit(req, res);
  }
);

export default router;
