import React, { useMemo } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileUp,
  HardDrive,
  Radio,
  Send,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TransferHistoryRecord, UserProfile } from '../types/jalpi';
import {
  computeUserOverviewStats,
  formatAdminLogTimestamp,
  formatBytes,
} from '../utils/transferLogic';

interface DashboardOverviewProps {
  userProfile: UserProfile;
  transfers: TransferHistoryRecord[];
  onNewTransfer: () => void;
  onViewAllTransfers: () => void;
}

const MODE_COLORS = ['#1D4ED8', '#0B1220'];

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  userProfile,
  transfers,
  onNewTransfer,
  onViewAllTransfers,
}) => {
  const stats = useMemo(() => computeUserOverviewStats(transfers), [transfers]);

  const recentTransfers = useMemo(
    () => transfers.filter((t) => t.status !== 'deleted').slice(0, 5),
    [transfers]
  );

  const hasPieData = stats.howYouSend.some((d) => d.value > 0);

  return (
    <section aria-labelledby="overview-heading" className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 id="overview-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
            Welcome back, {userProfile.displayName}
          </h1>
          <p className="text-sm text-[#475569]">
            Monitor your transfer usage, active vault links, and P2P vs Server Vault volume.
          </p>
        </div>

        <button
          type="button"
          onClick={onNewTransfer}
          className="min-h-[44px] px-5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors inline-flex items-center gap-2 self-start sm:self-auto whitespace-nowrap"
        >
          <Send className="w-4 h-4" />
          <span>New Transfer</span>
        </button>
      </div>

      {/* 4 Real KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#64748B]">Transfers Sent</p>
          <p className="font-mono text-2xl sm:text-3xl font-bold text-[#0B1220] tabular-nums">
            {stats.transfersSent}
          </p>
          <p className="text-[11px] text-[#64748B]">Active &amp; completed</p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#64748B]">Data Sent</p>
          <p className="font-mono text-2xl sm:text-3xl font-bold text-[#0B1220] tabular-nums">
            {formatBytes(stats.totalBytes)}
          </p>
          <p className="text-[11px] text-[#64748B]">Total original payload</p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#64748B]">Delivered</p>
          <p className="font-mono text-2xl sm:text-3xl font-bold text-[#15803D] tabular-nums">
            {stats.deliveredCount}
          </p>
          <p className="text-[11px] text-[#64748B]">Downloaded by recipients</p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#64748B]">This Month</p>
          <p className="font-mono text-2xl sm:text-3xl font-bold text-[#1D4ED8] tabular-nums">
            {stats.thisMonthCount}
          </p>
          <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
            {formatBytes(stats.thisMonthBytes)}
          </p>
        </div>
      </div>

      {/* Real Recharts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                <FileUp className="w-4 h-4 text-[#1D4ED8]" />
                <span>Data Sent (Last 14 Days)</span>
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Daily outbound volume in MB across Server Vault and Direct P2P transfers.
              </p>
            </div>
            <span className="text-[11px] font-mono text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 rounded-lg">
              14d Series
            </span>
          </div>

          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={stats.dailyDataSeries}
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              >
                <defs>
                  <linearGradient id="jalpiMbGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1D4ED8" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  minTickGap={14}
                />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} width={40} />
                <Tooltip
                  formatter={(value: unknown) => [`${Number(value || 0).toFixed(2)} MB`, 'Data Sent']}
                  contentStyle={{ borderRadius: 12, borderColor: '#CBD5E1', fontSize: 12 }}
                />
                <Area
                  type="monotone"
                  dataKey="mbSent"
                  stroke="#1D4ED8"
                  strokeWidth={2}
                  fill="url(#jalpiMbGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220]">How You Send</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Distribution between 7-Day Server Vault and Direct P2P.
            </p>
          </div>

          {hasPieData ? (
            <div className="h-48 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats.howYouSend}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={48}
                    outerRadius={72}
                    paddingAngle={4}
                  >
                    {stats.howYouSend.map((entry, idx) => (
                      <Cell key={entry.key} fill={MODE_COLORS[idx % MODE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#CBD5E1', fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center rounded-xl bg-[#F8FAFC] border border-dashed border-[#CBD5E1] text-xs text-[#64748B]">
              Send your first transfer to populate mode analytics.
            </div>
          )}

          <div className="space-y-2 pt-2 border-t border-[#E2E8F0] text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-[#0B1220] font-medium">
                <HardDrive className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>Server Vault</span>
              </span>
              <span className="font-mono font-bold tabular-nums">
                {stats.howYouSend[0]?.value ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-[#0B1220] font-medium">
                <Radio className="w-3.5 h-3.5 text-[#0B1220]" />
                <span>Direct P2P</span>
              </span>
              <span className="font-mono font-bold tabular-nums">
                {stats.howYouSend[1]?.value ?? 0}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Transfers Quick Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B1220]">Recent Transfers</h2>
            <p className="text-xs text-[#64748B]">
              Latest files sent from your workspace, including size, expiry, and payment status.
            </p>
          </div>
          <button
            type="button"
            onClick={onViewAllTransfers}
            className="text-xs font-semibold text-[#1D4ED8] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>View all transfers</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentTransfers.length === 0 ? (
          <div className="p-6 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-center space-y-2">
            <p className="text-sm font-semibold text-[#0B1220]">No transfers sent yet</p>
            <p className="text-xs text-[#64748B]">
              Click &ldquo;New Transfer&rdquo; above to share files via Direct P2P or 7-Day Vault.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Transfer &amp; Code</th>
                  <th className="py-3 px-4 font-semibold">Mode</th>
                  <th className="py-3 px-4 font-semibold">Size</th>
                  <th className="py-3 px-4 font-semibold">Expires</th>
                  <th className="py-3 px-4 font-semibold">Payment</th>
                  <th className="py-3 px-4 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {recentTransfers.map((tr) => (
                  <tr key={tr.code} className="bg-white">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#0B1220] truncate max-w-[220px]">
                        {tr.headline}
                      </div>
                      <div className="font-mono text-[11px] text-[#64748B]">{tr.code}</div>
                    </td>
                    <td className="py-3 px-4">{tr.mode === 'p2p' ? 'Direct P2P' : 'Server Vault'}</td>
                    <td className="py-3 px-4 font-mono tabular-nums">{formatBytes(tr.totalBytes)}</td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#64748B]">
                      {tr.expiresAt ? formatAdminLogTimestamp(tr.expiresAt) : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      {tr.priceFormatted} ·{' '}
                      <span
                        className={
                          tr.paymentStatus === 'paid' ? 'text-[#15803D]' : 'text-[#B45309]'
                        }
                      >
                        {tr.paymentStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right capitalize font-semibold">
                      <span className="inline-flex items-center gap-1">
                        {tr.status === 'delivered' && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" />
                        )}
                        <span>{tr.status}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
