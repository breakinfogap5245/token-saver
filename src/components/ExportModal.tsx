import React, { useEffect, useState } from "react";
import { X, FolderOpen, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { api } from "../api";
import type { RenderJob } from "../types";

interface Props {
  job: RenderJob | null;
  onClose: () => void;
  onCompleted?: () => void;
}

export const ExportModal: React.FC<Props> = ({ job: initialJob, onClose, onCompleted }) => {
  const [job, setJob] = useState<RenderJob | null>(initialJob);

  useEffect(() => {
    setJob(initialJob);
  }, [initialJob]);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    const timer = setInterval(async () => {
      try {
        const latest = await api.getRenderStatus(job.jobId);
        setJob(latest);
        if (latest.status === "done") {
          onCompleted?.();
        }
      } catch {
        // ignore transient poll error
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [job?.jobId, job?.status]);

  if (!job) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#161922] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-white">导出视频成片 · {job.compId}.mp4</h2>
            {typeof job.speed === "number" && Math.abs(job.speed - 1) >= 0.005 && (
              <span className="rounded-md bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[11px] font-mono font-semibold text-amber-300">
                全片 {job.speed.toFixed(2).replace(/0$/, "")}x 变速
              </span>
            )}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex items-center gap-3">
            {job.status === "running" && <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />}
            {job.status === "done" && <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />}
            {job.status === "error" && <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />}
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-white">{job.phase}</div>
              <div className="text-xs text-slate-400 truncate mt-0.5">{job.outFile}</div>
            </div>
            <span className="text-sm font-semibold text-amber-300">{job.progress}%</span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${
                job.status === "error" ? "bg-red-500" : job.status === "done" ? "bg-emerald-500" : "bg-amber-400"
              }`}
              style={{ width: `${job.progress}%` }}
            />
          </div>

          {job.error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
              {job.error}
            </div>
          )}

          {job.logs.length > 0 && (
            <details className="text-xs text-slate-400">
              <summary className="cursor-pointer hover:text-slate-200 select-none">查看详细渲染日志</summary>
              <pre className="mt-2 max-h-36 overflow-y-auto rounded-lg bg-[#0e1015] p-3 text-[11px] text-slate-400 font-mono">
                {job.logs.slice(-15).join("\n")}
              </pre>
            </details>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 px-6 py-4 bg-[#12151d]">
          {job.status === "done" && (
            <button
              onClick={() => api.openFolder(job.outFile)}
              className="flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-amber-400"
            >
              <FolderOpen className="w-4 h-4" />
              在文件夹中查看成片
            </button>
          )}
          <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/10">
            {job.status === "running" ? "后台继续导出" : "完成"}
          </button>
        </div>
      </div>
    </div>
  );
};
