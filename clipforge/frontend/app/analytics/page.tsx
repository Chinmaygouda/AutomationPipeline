'use client';

import React, { useEffect, useState } from 'react';
import { getPipelineSummary, getABTests, getChannelInsights } from '@/lib/api';

export default function AnalyticsPage() {
  const [summary, setSummary] = useState<any>(null);
  const [abTests, setAbTests] = useState<any[]>([]);
  const [insights, setInsights] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = async () => {
    try {
      setLoading(true);
      const [sum, ab, ins] = await Promise.all([
        getPipelineSummary().catch(() => null),
        getABTests().catch(() => []),
        getChannelInsights().catch(() => null),
      ]);
      if (sum) setSummary(sum);
      setAbTests(ab || []);
      if (ins) setInsights(ins);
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
            Real-time telemetry, auto-optimizer status, A/B title testing, and reinforcement learning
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
        <>
          {/* Top Summary Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 20, marginBottom: 28 }}>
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

            {/* Card 3: A/B Experiments */}
            <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
              <div style={{ fontSize: 13, color: '#fbbf24', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
                🧪 A/B Title Experiments
              </div>
              <div style={{ fontSize: 32, fontWeight: 800, color: '#f8fafc' }}>
                {abTests.length}
              </div>
              <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
                Active / Completed Title Tests
              </div>
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span style={{ color: '#64748b' }}>Swapped for Lift:</span>
                <span style={{ fontWeight: 600, color: '#fbbf24' }}>
                  {abTests.filter(t => t.status === 'swapped' || t.winner_variant === 'B').length}
                </span>
              </div>
            </div>
          </div>

          {/* Phase 14 — Reinforcement Learning Insights */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 28 }}>
            <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: '#34d399', margin: '0 0 14px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>🏆</span> Reinforcement Learning: Winning Patterns
              </h3>
              <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 14 }}>
                Top performing titles whose structural patterns are automatically prioritized in future prompt cycles:
              </p>
              {insights?.top_performing?.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {insights.top_performing.map((clip: any, idx: number) => (
                    <div key={idx} style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(52,211,153,0.06)', border: '1px solid rgba(52,211,153,0.2)', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 500 }}>"{clip.title}"</span>
                      <span style={{ color: '#34d399', fontWeight: 700 }}>{(clip.analytics_view_score || 0).toFixed(1)} VSI</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic' }}>
                  No historical winners recorded yet. Run pipeline tasks to populate memory.
                </div>
              )}
            </div>

            <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: '#f87171', margin: '0 0 14px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>⚠️</span> Negative Reinforcement: Underperforming Patterns
              </h3>
              <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 14 }}>
                Low-scoring title phrasing that the LLM is explicitly instructed to avoid:
              </p>
              {insights?.bottom_performing?.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {insights.bottom_performing.map((clip: any, idx: number) => (
                    <div key={idx} style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(248,113,113,0.06)', border: '1px solid rgba(248,113,113,0.2)', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 500 }}>"{clip.title}"</span>
                      <span style={{ color: '#f87171', fontWeight: 700 }}>{(clip.analytics_view_score || 0).toFixed(1)} VSI</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic' }}>
                  No underperforming titles logged.
                </div>
              )}
            </div>
          </div>

          {/* Phase 14 — Active & Completed A/B Experiments Table */}
          <div style={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: 12, padding: 22 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 16px 0' }}>
              🧪 Active & Completed Title A/B Tests
            </h3>

            {abTests.length > 0 ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8' }}>
                      <th style={{ padding: '10px 12px' }}>Status</th>
                      <th style={{ padding: '10px 12px' }}>Variant A (Curiosity)</th>
                      <th style={{ padding: '10px 12px' }}>Variant B (Direct Action)</th>
                      <th style={{ padding: '10px 12px' }}>Active</th>
                      <th style={{ padding: '10px 12px' }}>Score A vs B</th>
                    </tr>
                  </thead>
                  <tbody>
                    {abTests.map((exp: any) => (
                      <tr key={exp.id} style={{ borderBottom: '1px solid #1e293b' }}>
                        <td style={{ padding: '12px' }}>
                          <span style={{
                            padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 600,
                            background: exp.status === 'swapped' ? 'rgba(251,191,36,0.15)' : exp.status === 'completed' ? 'rgba(52,211,153,0.15)' : 'rgba(99,102,241,0.15)',
                            color: exp.status === 'swapped' ? '#fbbf24' : exp.status === 'completed' ? '#34d399' : '#818cf8',
                            border: `1px solid ${exp.status === 'swapped' ? 'rgba(251,191,36,0.3)' : exp.status === 'completed' ? 'rgba(52,211,153,0.3)' : 'rgba(99,102,241,0.3)'}`
                          }}>
                            {exp.status.toUpperCase()}
                          </span>
                        </td>
                        <td style={{ padding: '12px', fontWeight: exp.active_variant === 'A' ? 700 : 400 }}>
                          {exp.variant_a_title}
                        </td>
                        <td style={{ padding: '12px', fontWeight: exp.active_variant === 'B' ? 700 : 400 }}>
                          {exp.variant_b_title}
                        </td>
                        <td style={{ padding: '12px' }}>
                          <span style={{ fontWeight: 700, color: exp.active_variant === 'B' ? '#fbbf24' : '#38bdf8' }}>
                            Variant {exp.active_variant}
                          </span>
                        </td>
                        <td style={{ padding: '12px' }}>
                          {(exp.vsi_score_a || 0).toFixed(1)} vs {(exp.vsi_score_b || 0).toFixed(1)} VSI
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ padding: '32px 0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                No active A/B title experiments yet. Trigger video processing or auto-optimization to start experiments automatically.
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

