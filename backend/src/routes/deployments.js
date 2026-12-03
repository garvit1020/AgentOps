import express from 'express';
import * as db from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  try {
    const deployments = db.getDeployments(req.user.id);
    res.json({ data: deployments });
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.get('/current', (req, res) => {
  try {
    const deployment = db.getCurrentDeployment(req.user.id);
    if (!deployment) {
      return res.status(404).json({ error: 'No active deployment found' });
    }
    res.json(deployment);
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.get('/:id', (req, res) => {
  try {
    const deployment = db.getDeploymentById(req.params.id, req.user.id);
    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }
    res.json(deployment);
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.post('/:id/rollback', (req, res) => {
  try {
    const deployment = db.getDeploymentById(req.params.id, req.user.id);
    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }
    res.json({ message: 'Rollback triggered successfully', deployment });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

export default router;
