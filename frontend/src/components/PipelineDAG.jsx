import React, { useState, useMemo, useCallback } from 'react';
import ReactFlow, {
  Background, Controls, MiniMap,
  useNodesState, useEdgesState, MarkerType
} from 'reactflow';
import 'reactflow/dist/style.css';
import { CheckCircle2, Loader2, XCircle, Circle, Info } from 'lucide-react';

const STATUS_STYLE = {
  success: { border: '#10b981', bg: 'rgba(16,185,129,0.12)', text: '#34d399', label: 'Success' },
  running: { border: '#3b82f6', bg: 'rgba(59,130,246,0.16)', text: '#60a5fa', label: 'Running' },
  failed:  { border: '#ef4444', bg: 'rgba(239,68,68,0.14)',  text: '#fca5a5', label: 'Failed' },
  idle:    { border: 'rgba(255,255,255,0.18)', bg: 'rgba(6,16,35,0.9)', text: '#94a3b8', label: 'Idle' },
};

export default function PipelineDAG({ steps = {} }) {
  const [selectedNode, setSelectedNode] = useState(null);

  const initialNodes = useMemo(() => {
    const ca = steps.code_analysis || 'idle';
    const ci = steps.cicd || 'idle';
    const dep = steps.deployment || 'idle';
    const mon = steps.monitoring || 'idle';

    const specs = [
      { id: 'code_analysis', label: '🔍 Code Analysis',     sub: 'AST & Dependency Audit', status: ca,  pos: { x: 20,  y: 120 } },
      { id: 'unit_tests',    label: '⚡ Parallel Unit Tests',sub: 'Jest / PyTest Runner',   status: ci,  pos: { x: 260, y: 40  } },
      { id: 'security_scan', label: '🛡️ Security Scan',      sub: 'SAST & CVE Check',       status: ci,  pos: { x: 260, y: 200 } },
      { id: 'docker_build',  label: '🐳 Docker Build',       sub: 'Multi-stage OCI Image',  status: dep, pos: { x: 510, y: 120 } },
      { id: 'canary_k8s',    label: '☸️ Canary K8s Rollout', sub: 'Zero-downtime Deploy',   status: dep, pos: { x: 750, y: 120 } },
      { id: 'monitoring',    label: '📊 Prometheus Monitor', sub: 'SLA & Pod Health',       status: mon, pos: { x: 990, y: 120 } },
    ];

    return specs.map(n => {
      const st = STATUS_STYLE[n.status] || STATUS_STYLE.idle;
      return {
        id: n.id,
        position: n.pos,
        data: {
          label: (
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: '#f1f5f9' }}>{n.label}</div>
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>{n.sub}</div>
              <div style={{ fontSize: 10, fontWeight: 700, color: st.text, marginTop: 4 }}>● {st.label}</div>
            </div>
          ),
          meta: n,
        },
        style: {
          background: st.bg,
          border: `1.5px solid ${st.border}`,
          borderRadius: 12,
          padding: '10px 14px',
          width: 190,
          boxShadow: n.status === 'running' ? '0 0 18px rgba(59,130,246,0.35)' : '0 4px 14px rgba(0,0,0,0.4)',
        },
      };
    });
  }, [steps]);

  const initialEdges = useMemo(() => {
    const animated = steps.code_analysis === 'running' || steps.cicd === 'running' || steps.deployment === 'running';
    const mkEdge = (source, target) => ({
      id: `${source}-${target}`,
      source,
      target,
      animated: animated || true,
      style: { stroke: '#3b82f6', strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#3b82f6' },
    });
    return [
      mkEdge('code_analysis', 'unit_tests'),
      mkEdge('code_analysis', 'security_scan'),
      mkEdge('unit_tests', 'docker_build'),
      mkEdge('security_scan', 'docker_build'),
      mkEdge('docker_build', 'canary_k8s'),
      mkEdge('canary_k8s', 'monitoring'),
    ];
  }, [steps]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  React.useEffect(() => {
    setNodes(initialNodes);
    setEdges(initialEdges);
  }, [initialNodes, initialEdges, setNodes, setEdges]);

  const onNodeClick = useCallback((_, node) => {
    setSelectedNode(node?.data?.meta || null);
  }, []);

  const renderStatusIcon = (st) => {
    if (st === 'success') return <CheckCircle2 size={15} color="#10b981" />;
    if (st === 'running') return <Loader2 size={15} color="#3b82f6" style={{ animation: 'rotate 1s linear infinite' }} />;
    if (st === 'failed') return <XCircle size={15} color="#ef4444" />;
    return <Circle size={15} color="#64748b" />;
  };

  return (
    <div style={{
      display: 'grid', gridTemplateColumns: selectedNode ? '1fr 250px' : '1fr',
      gap: 12, height: 370,
    }}>
      <div style={{
        background: '#000d1a', borderRadius: 14,
        border: '1px solid var(--border)', overflow: 'hidden', position: 'relative',
      }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          fitView
        >
          <Background color="rgba(255,255,255,0.06)" gap={18} />
          <Controls />
          <MiniMap
            nodeColor={() => '#3b82f6'}
            maskColor="rgba(2,8,23,0.75)"
            style={{ background: '#030d1a', border: '1px solid var(--border)' }}
          />
        </ReactFlow>
      </div>

      {selectedNode && (
        <div className="glass-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700 }}>NODE DETAILS</span>
            <button onClick={() => setSelectedNode(null)} style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>✕</button>
          </div>
          <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>{selectedNode.label}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{selectedNode.sub}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
            {renderStatusIcon(selectedNode.status)}
            <span style={{ fontSize: '0.8rem', textTransform: 'capitalize', fontWeight: 600 }}>
              {selectedNode.status}
            </span>
          </div>
          <div style={{
            marginTop: 'auto', padding: 10, borderRadius: 8,
            background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.2)',
            fontSize: '0.72rem', color: '#93c5fd', display: 'flex', gap: 6,
          }}>
            <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Drag nodes to rearrange the pipeline DAG topology.</span>
          </div>
        </div>
      )}
    </div>
  );
}
