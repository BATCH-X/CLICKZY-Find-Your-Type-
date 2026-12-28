import { Router } from 'express';
import {
  changeUsername,
  discoverUsers,
  getProfileByUsername,
  getSuggestions,
  searchUsers,
  toggleFollow,
  updateProfile,
  uploadProfileAvatar,
} from '../controllers/userController.ts';
import { optionalAuth, requireAuth, requireDb } from '../middleware/auth.ts';
import { uploadAvatar } from '../middleware/upload.ts';

const router = Router();

router.get('/suggestions', requireDb, optionalAuth, getSuggestions);
router.get('/search', requireDb, optionalAuth, searchUsers);
router.post('/discover', requireDb, requireAuth, discoverUsers);
router.put('/me', requireDb, requireAuth, updateProfile);
router.put('/me/username', requireDb, requireAuth, changeUsername);
router.post('/me/avatar', requireDb, requireAuth, uploadAvatar.single('avatar'), uploadProfileAvatar);
router.post('/:userId/follow', requireDb, requireAuth, toggleFollow);
router.get('/:username', requireDb, optionalAuth, getProfileByUsername);

export default router;
