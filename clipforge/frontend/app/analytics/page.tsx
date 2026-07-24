'use client';

import React, { useEffect, useState } from 'react';
import { getPipelineSummary } from '@/lib/api';

export default function AnalyticsPage() {
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = async () => {
    try {
      setLoading(true);
      const data = await getPipelineSummary();
      setSummary(data);
      setError('');
    } catch (err: any) {
      setError(err.message || 'Failed to load pipeline summary');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 15000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div style={{ padding: '32px 24px', maxWidth: 1200, margin: '0 auto', color: '#f8fafc' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 700, margin: 0, letterSpacing: '-0.5px' }}>
            Pipeline & Analytics Dashboard
          </h1>
          <p style={{ color: '#94a3b8', marginTop: 4, fontSize: 14 }}>
            Real-time telemetry, auto-optimizer status, and SEO health metrics
          </p>
        </div>
        <button
          onClick={loadData}
          style={{
            padding: '10px 18px',
            backgroundColor: '#1e293b',
            border: '1px solid #334155',
            color: '#e2e8f0',
            borderRadius: 8,
            cursor: 'pointer',
            fontWeight: 600,
            fontSize: 13,
            transition: 'all 0.2s',
          }}
        >
          🔄 Refresh Metrics
        </button>
      </div>

      {error && (
        <div style={{ padding: '14px 18px', backgroundColor: '#450a0a', border: '1px solid #991b1b', borderRadius: 8, color: '#fca5a5', marginBottom: 24 }}>
          ⚠️ {error}
        </div>
      )}

      {loading && !summary ? (
        <div style={{ textAlign: 'center', padding: '60px 0', color: '#64748b' }}>
          Loading pipeline telemetry...
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 20 }}>
          {/* Card 1: Pipeline Health */}
          <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
            <div style={{ fontSize: 13, color: '#38bdf8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
              ⚡ Engine Performance
            </div>
            <div style={{ fontSize: 32, fontWeight: 800, color: '#f8fafc' }}>
              {summary?.pipeline?.successful_phases || 0}
            </div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
              Successful Execution Phases
            </div>
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ color: '#64748b' }}>Avg Speed:</span>
              <span style={{ fontWeight: 600, color: '#e2e8f0' }}>{summary?.pipeline?.avg_phase_duration_ms || 0} ms</span>
            </div>
          </div>

          {/* Card 2: Auto-Optimizer */}
          <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
            <div style={{ fontSize: 13, color: '#c084fc', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
              🤖 AI Auto-Optimizer
            </div>
            <div style={{ fontSize: 32, fontWeight: 800, color: '#f8fafc' }}>
              {summary?.optimizer?.total_optimization_attempts || 0}
            </div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
              Optimization Runs Completed
            </div>
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ color: '#64748b' }}>Active Tracking Queue:</span>
              <span style={{ fontWeight: 600, color: '#34d399' }}>{summary?.tracking?.active_videos || 0} videos</span>
            </div>
          </div>

          {/* Card 3: SEO Quality */}
          <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
            <div style={{ fontSize: 13, color: '#fbbf24', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
              📈 SEO Quality Index
            </div>
            <div style={{ fontSize: 32, fontWeight: 800, color: '#f8fafc' }}>
              {summary?.seo?.avg_seo_score || 0}<span style={{ fontSize: 18, color: '#64748b' }}>/100</span>
            </div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
              Average SEO Score
            </div>
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ color: '#64748b' }}>Total SEO Snapshots:</span>
              <span style={{ fontWeight: 600, color: '#fbbf24' }}>{summary?.seo?.total_seo_snapshots || 0}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
