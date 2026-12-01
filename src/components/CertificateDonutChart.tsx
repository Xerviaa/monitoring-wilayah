"use client";

import React, { useMemo } from "react";

export const CERTIFICATE_TYPES = [
  "CBIB",
  "CPIB",
  "CPPIB",
  "CPOIB",
  "CDOIB",
  "CPIB Kapal",
  "HACCP",
  "SKP",
  "SPDI",
] as const;

const CERTIFICATE_COLORS: Record<string, string> = {
  CBIB: "#ec4899",        // Pink
  CPIB: "#0ea5e9",        // Biru Cerah
  CPPIB: "#f97316",       // Oranye
  CPOIB: "#10b981",       // Hijau Zamrud
  CDOIB: "#8b5cf6",       // Ungu
  "CPIB Kapal": "#eab308",// Kuning Emas
  HACCP: "#ef4444",       // Merah
  SKP: "#14b8a6",         // Teal
  SPDI: "#6366f1",        // Indigo
};

interface RecordItem {
  certificate_type?: string | null;
  regency?: string | null;
  [key: string]: unknown;
}

interface CertificateDonutChartProps {
  data: RecordItem[];
  selectedRegency: string; // misal: "ALL" atau nama kabupaten/kota terpilih
}

export default function CertificateDonutChart({
  data,
  selectedRegency,
}: CertificateDonutChartProps) {
  const { slices, total } = useMemo(() => {
    const counts: Record<string, number> = {};
    CERTIFICATE_TYPES.forEach((type) => {
      counts[type] = 0;
    });

    data.forEach((item) => {
      const type = item.certificate_type?.trim();
      if (type && Object.prototype.hasOwnProperty.call(counts, type)) {
        counts[type] += 1;
      }
    });

    const totalCount = Object.values(counts).reduce((sum, v) => sum + v, 0);

    let cumulativePercent = 0;
    const computedSlices = CERTIFICATE_TYPES.map((type) => {
      const count = counts[type];
      const percent = totalCount > 0 ? (count / totalCount) * 100 : 0;
      const startPercent = cumulativePercent;
      cumulativePercent += percent;

      return {
        type,
        count,
        percent,
        startPercent,
        color: CERTIFICATE_COLORS[type] || "#38bdf8",
      };
    }).filter((s) => s.count > 0);

    return { slices: computedSlices, total: totalCount };
  }, [data]);

  const scopeLabel =
    !selectedRegency || selectedRegency === "ALL" || selectedRegency === "Semua Kabupaten / Kota"
      ? "Seluruh Provinsi Bali"
      : selectedRegency;

  // Konfigurasi SVG Donut
  const size = 230;
  const strokeWidth = 46;
  const center = size / 2;
  const radius = center - strokeWidth / 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0b1324] p-5 text-slate-100 shadow-lg">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold tracking-wide text-white uppercase">
            Jenis Sertifikasi
          </h3>
          <p className="text-xs text-slate-400">
            Cakupan: <span className="font-medium text-sky-400">{scopeLabel}</span>
          </p>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1 text-xs font-medium text-sky-300">
          {total} total data
        </span>
      </div>

      {total === 0 ? (
        <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
          Belum ada data sertifikasi untuk wilayah ini
        </div>
      ) : (
        <div className="flex flex-col items-center">
          <div className="relative flex items-center justify-center">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
              <g transform={`rotate(-90 ${center} ${center})`}>
                {slices.map((slice) => {
                  const dashArray = `${(slice.percent / 100) * circumference} ${circumference}`;
                  const dashOffset = -((slice.startPercent / 100) * circumference);

                  return (
                    <circle
                      key={slice.type}
                      r={radius}
                      cx={center}
                      cy={center}
                      fill="transparent"
                      stroke={slice.color}
                      strokeWidth={strokeWidth}
                      strokeDasharray={dashArray}
                      strokeDashoffset={dashOffset}
                      className="transition-all duration-300"
                    />
                  );
                })}
              </g>

              {/* Label persentase pada tiap irisan */}
              {slices.map((slice) => {
                if (slice.percent < 6) return null; // Sembunyikan teks jika irisan terlalu sempit
                const midPercent = slice.startPercent + slice.percent / 2;
                const angleRad = ((midPercent / 100) * 360 - 90) * (Math.PI / 180);
                const labelX = center + radius * Math.cos(angleRad);
                const labelY = center + radius * Math.sin(angleRad);

                return (
                  <text
                    key={`label-${slice.type}`}
                    x={labelX}
                    y={labelY}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="fill-slate-950 text-[11px] font-bold select-none"
                  >
                    {slice.percent.toFixed(1).replace(".", ",")}%
                  </text>
                );
              })}
            </svg>

            {/* Teks tengah donut */}
            <div className="pointer-events-none absolute flex flex-col items-center text-center">
              <span className="text-xl font-bold text-white">{total}</span>
              <span className="text-[11px] text-slate-400">Sertifikat</span>
            </div>
          </div>

          {/* Legenda 9 Jenis Sertifikat */}
          <div className="mt-5 grid w-full grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
            {CERTIFICATE_TYPES.map((type) => {
              const found = slices.find((s) => s.type === type);
              const count = found ? found.count : 0;
              const pct = found ? found.percent.toFixed(1).replace(".", ",") : "0";

              return (
                <div
                  key={type}
                  className="flex items-center justify-between rounded-lg bg-slate-900/60 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 truncate">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: CERTIFICATE_COLORS[type] }}
                    />
                    <span className="truncate font-medium text-slate-200">{type}</span>
                  </div>
                  <span className="ml-1 shrink-0 text-slate-400">
                    {count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}