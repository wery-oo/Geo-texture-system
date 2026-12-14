"use client";

import type { DemAdjustment } from "../lib/dem-processing";
import { SteppedAdjustment } from "./InspectorSection";
import styles from "./MapSelector.module.css";

const adjustments = [
  { value: "deepen", label: "加深" },
  { value: "lighten", label: "减淡" },
  { value: "smooth", label: "柔滑" },
] as const;
const brushSizes = [4, 7, 10, 12, 15, 18, 22, 26, 31, 36];
const brushStrengths = [0.05, 0.1, 0.2, 0.35, 0.45, 0.55, 0.65, 0.75, 0.9, 1];

export interface DemBrushSettings {
  mode: DemAdjustment | null;
  strength: number;
  size: number;
}

interface Props {
  settings: DemBrushSettings;
  onChange: (settings: DemBrushSettings) => void;
  hasData: boolean;
  canUndo: boolean;
  message: string;
  onUndo: () => void;
  onReset: () => void;
}

export default function DemProcessingPanel({ settings, onChange, hasData, canUndo, message, onUndo, onReset }: Props) {
  const { mode, strength, size } = settings;
  return (
    <div className={styles.demBrushControls}>
      <p>在地块表面按住拖动。加深让山脊更高、沟谷更深，减淡收弱起伏，柔滑平顺细节。</p>
      <div className={styles.renderPresets} role="group" aria-label="地形画笔">
        {adjustments.map(({ value, label }) => (
          <button key={value} type="button" disabled={!hasData} aria-pressed={mode === value}
            onClick={() => onChange({ ...settings, mode: mode === value ? null : value })}>{label}</button>
        ))}
      </div>
      <SteppedAdjustment label="画笔大小" levels={brushSizes} value={size}
        format={value => `${value}%`} onChange={size => onChange({ ...settings, size })} />
      <SteppedAdjustment label="画笔强度" levels={brushStrengths} value={strength}
        format={value => `${value}×`} onChange={strength => onChange({ ...settings, strength })} />
      <div className={styles.demHistory} role="group" aria-label="调整记录">
        <button type="button" disabled={!canUndo} onClick={onUndo}>撤销</button>
        <button type="button" disabled={!canUndo} onClick={onReset}>恢复全部</button>
      </div>
      {(!hasData || message) && <p role="status">{hasData ? message : "该选区暂无有效 DEM。"}</p>}
    </div>
  );
}
