import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';
export const API_ORIGIN = API_BASE_URL.replace(/\/api\/?$/, '');
export const WS_BASE_URL =
  import.meta.env.VITE_WS_URL ||
  API_ORIGIN.replace(/^http/, 'ws');

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('agentops_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const api = {
  register: (data) => apiClient.post('/auth/register', data),
  login: (data) => apiClient.post('/auth/login', data),
  getMe: () => apiClient.get('/auth/me'),
  getPipeline: (id) => apiClient.get(`/pipeline/${id}`),
  triggerPipeline: (data) => apiClient.post('/pipeline/trigger', data),
  rerunPipeline: (id) => apiClient.post(`/pipeline/${id}/rerun`),
  deletePipeline: (id) => apiClient.delete(`/pipeline/${id}`),
  getRepoInfo: (url) => apiClient.get('/repo/info', { params: { url } }),
  getAgents: () => apiClient.get('/agents'),
  getHealth: () => apiClient.get('/health'),
  getDeployments: () => apiClient.get('/deployments'),
  rollbackDeployment: (id) => apiClient.post(`/deployments/${id}/rollback`),
  getMonitoringMetrics: () => apiClient.get('/monitoring/metrics'),
  getAlerts: () => apiClient.get('/alerts'),
  getLogs: (params) => apiClient.get('/logs', { params }),
  getPipelineHistory: (params) => apiClient.get('/pipeline/history', { params }),
  resolveAlert: (id) => apiClient.post(`/alerts/${id}/resolve`),
  sendChatMessage: (message) => apiClient.post('/chat', { message }),
  generateAutoFix: (data) => apiClient.post('/autofix/generate', data),
  createAutoFixPR: (data) => apiClient.post('/autofix/create-pr', data),
  getFinOpsAnalysis: () => apiClient.get('/finops/analysis'),
  testWebhook: (data) => apiClient.post('/webhooks/test', data),
  configureWebhook: (data) => apiClient.post('/webhooks/configure', data),
  getTeamMembers: () => apiClient.get('/team/members'),
  inviteTeamMember: (data) => apiClient.post('/team/invite', data),
  updateTeamRole: (data) => apiClient.put('/team/role', data),
  sharePipelineReport: (id) => apiClient.get(`/team/share/${id}`),
};

// Error handling interceptor
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error('API Error:', error);
    if (error?.response?.status === 401) {
      const path = window.location.pathname;
      if (path !== '/login' && path !== '/register' && path !== '/') {
        localStorage.removeItem('agentops_token');
        localStorage.removeItem('agentops_user');
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;
