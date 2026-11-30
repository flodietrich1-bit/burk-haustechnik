import React, { useMemo } from 'react';
import type { Position, Booking, MeasurementSection } from '../types';
import { PieChart } from 'lucide-react';
import { useMaterialMetrics } from './material/useMaterialMetrics';

interface AnalyticsViewProps {
  positions: Position[];
  bookings: Booking[];
  sections?: MeasurementSection[];
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ positions, bookings, sections = [] }) => {
  const getPositionMetrics = useMaterialMetrics([], bookings, sections);
  const stats = useMemo(() => {
    let totalBudget = 0;
    let deliveredValue = 0;
    let capturedPositions = 0;
    let submittedPositions = 0;
    let draftPositions = 0;
    const groupTotals: Record<string, { count: number; value: number; delivered: number }> = {};

    positions.forEach(p => {
      const metrics = getPositionMetrics(p);
      if (metrics.installed > 0) capturedPositions += 1;
      if (metrics.submittedQty > 0) submittedPositions += 1;
      if (metrics.draftQty > 0) draftPositions += 1;
      const price = Number(p.unitPrice) || 0;
      const plannedQty = Number(p.qty) || 0;
      const deliveredQty = Number(p.deliveredQty) || 0;
      totalBudget += plannedQty * price;
      deliveredValue += deliveredQty * price;

      if (!groupTotals[p.group]) {
        groupTotals[p.group] = { count: 0, value: 0, delivered: 0 };
      }
      groupTotals[p.group].count += 1;
      groupTotals[p.group].value += plannedQty * price;
      groupTotals[p.group].delivered += deliveredQty * price;
    });

    return {
      totalBudget,
      deliveredValue,
      capturedPositions,
      submittedPositions,
      draftPositions,
      deliveredPercent: totalBudget > 0 ? Math.round((deliveredValue / totalBudget) * 100) : 0,
      groupTotals
    };
  }, [positions, getPositionMetrics]);

  return (
    <div className="space-y-6">
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
        <h2 className="text-lg font-bold text-slate-800">Kennzahlen & Liquiditätsanalyse</h2>
        <p className="text-xs text-slate-500">
          Umfassende Übersicht aller Materialbudgets, Ist-Kosten und Verbrauchsentwicklungen
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Positionen mit erfasstem Verbrauch</p>
          <p className="text-2xl font-bold text-slate-900">{stats.capturedPositions} / {positions.length}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Positionen mit eingereichtem Verbrauch</p>
          <p className="text-2xl font-bold text-emerald-700">{stats.submittedPositions}</p>
        </div>
        <div className="p-5 rounded-xl border border-amber-200 bg-amber-50/40 shadow-sm">
          <p className="text-xs font-semibold text-amber-800">Positionen im Live-Entwurf</p>
          <p className="text-2xl font-bold text-amber-900">{stats.draftPositions}</p>
          <p className="text-[11px] text-amber-700">Noch nicht eingereicht</p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-1">
          <p className="text-xs font-semibold text-slate-400">Gesamtes Materialbudget (LV)</p>
          <p className="text-2xl font-bold text-slate-900">
            {stats.totalBudget > 0 ? `${stats.totalBudget.toLocaleString('de-DE', { minimumFractionDigits: 2 })} €` : 'Kaufmännische Werte hinterlegt'}
          </p>
          <div className="text-[11px] text-slate-500 font-medium pt-1">Basierend auf {positions.length} LV-Positionen</div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-1">
          <p className="text-xs font-semibold text-slate-400">Geliefertes Material</p>
          <p className="text-2xl font-bold text-[#2FA36B]">
            {stats.deliveredValue > 0 ? `${stats.deliveredValue.toLocaleString('de-DE', { minimumFractionDigits: 2 })} €` : 'Echtzeit-Tracking'}
          </p>
          <div className="text-[11px] text-emerald-600 font-medium pt-1">{stats.deliveredPercent}% des Gesamtbudgets geliefert</div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-1">
          <p className="text-xs font-semibold text-slate-400">Offenes Restbudget</p>
          <p className="text-2xl font-bold text-[#3B82C4]">
            {(stats.totalBudget - stats.deliveredValue) > 0 ? `${(stats.totalBudget - stats.deliveredValue).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €` : '-'}
          </p>
          <div className="text-[11px] text-slate-500 font-medium pt-1">Verbleibende Lieferabrufe</div>
        </div>
      </div>

      {/* Group Breakdown */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
          <PieChart className="w-4 h-4 text-[#3B82C4]" />
          <span>Verteilung nach Gewerk / Titeln</span>
        </h3>

        <div className="space-y-3">
          {Object.entries(stats.groupTotals).map(([group, data]) => {
            const groupPercent = stats.totalBudget > 0 ? Math.round((data.value / stats.totalBudget) * 100) : 0;
            return (
              <div key={group} className="space-y-1 text-xs">
                <div className="flex justify-between font-semibold text-slate-700">
                  <span>{group} ({data.count} Positionen)</span>
                  <span>{data.value > 0 ? `${data.value.toLocaleString('de-DE')} €` : ''}</span>
                </div>
                <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                  <div
                    className="bg-[#3B82C4] h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.max(5, groupPercent)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
