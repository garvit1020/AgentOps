import express from 'express';
import * as db from '../db/database.js';
import * as agentService from '../services/agentService.js';
import { requireAuth } from '../middleware/auth.js';
import { v4 as uuidv4 } from 'uuid';

const router = express.Router();

router.use(requireAuth);

router.get('/current', (req, res) => {
  try {
    const pipeline = db.getCurrentPipeline(req.user.id);
    if (!pipeline) {
      return res.status(404).json({ error: 'No current pipeline run found' });
    }
    res.json(pipeline);
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.get('/history', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const history = db.getPipelineHistory(req.user.id, limit, offset);
    res.json({ data: history });
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const pipeline = db.getPipelineById(req.params.id, req.user.id);
    if (!pipeline) {
      return res.status(404).json({ error: 'Pipeline not found' });
    }
    res.json(pipeline);
  } catch (error) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id/logs', (req, res) => {
  try {
    const pipeline = db.getPipelineById(req.params.id, req.user.id);
    if (!pipeline) {
      return res.status(404).json({ error: 'Pipeline not found' });
    }
    const logs = db.getLogsByPipeline(req.params.id, req.user.id);
    res.json({ data: logs });
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.post('/trigger', async (req, res) => {
  const { repo_url, branch = 'main', deploy_target = 'kubernetes' } = req.body || {};
  if (!repo_url) {
    return res.status(400).json({ error: 'repo_url is required' });
  }

  const pipelineId = `pipe_${Date.now()}_${uuidv4().slice(0, 6)}`;
  let pipelineNumber = null;
  try {
    pipelineNumber = db.insertPipeline(uuidv4(), pipelineId, repo_url, branch, req.user.id, deploy_target);
  } catch (dbErr) {
    console.error('[Pipeline] DB insert error:', dbErr.message);
    return res.status(500).json({ error: 'Failed to save pipeline' });
  }

  try {
    await agentService.triggerPipeline(repo_url, branch, req.user.id, pipelineId);
    return res.status(200).json({
      message: 'Pipeline triggered',
      pipeline_id: pipelineId,
      pipeline_number: pipelineNumber,
      repo_url,
      branch,
      deploy_target,
      status: 'running',
      mode: 'live',
    });
  } catch (err) {
    return res.status(200).json({
      message: 'Pipeline triggered (demo mode)',
      pipeline_id: pipelineId,
      pipeline_number: pipelineNumber,
      repo_url,
      branch,
      deploy_target,
      status: 'running',
      mode: 'demo',
    });
  }
});

router.post('/:id/rerun', async (req, res) => {
  try {
    const existing = db.getPipelineById(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ error: 'Pipeline not found' });
    }
    const pipelineId = `pipe_${Date.now()}_${uuidv4().slice(0, 6)}`;
    const branch = existing.branch || 'main';
    const deployTarget = existing.deploy_target || 'kubernetes';
    const pipelineNumber = db.insertPipeline(uuidv4(), pipelineId, existing.repo_url, branch, req.user.id, deployTarget);
    try {
      await agentService.triggerPipeline(existing.repo_url, branch, req.user.id, pipelineId);
    } catch (_) { /* demo fallback handled inside agentService */ }
    return res.status(200).json({
      message: 'Pipeline rerun triggered',
      pipeline_id: pipelineId,
      pipeline_number: pipelineNumber,
      repo_url: existing.repo_url,
      branch,
      deploy_target: deployTarget,
      status: 'running',
    });
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

router.delete('/:id', (req, res) => {
  try {
    const result = db.deletePipeline(req.params.id, req.user.id);
    if (!result || result.changes === 0) {
      return res.status(404).json({ error: 'Pipeline not found' });
    }
    res.json({ message: 'Pipeline run deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Database error' });
  }
});

export default router;
