import { Flashlight, Mountain } from "lucide-react";
import type { CSSProperties, PointerEvent } from "react";
import {
  cartographicSatellite,
  initialAtlas,
  originalSatellite,
  type AtlasSettings,
} from "../lib/atlas-surface";
import { AdvancedSettings, InspectorSwitch, SteppedAdjustment } from "./InspectorSection";
import styles from "./MapSelector.module.css";

type SatelliteSettings = typeof originalSatellite;

const satellitePresets = [
  { label: "原色", value: originalSatellite, description: "保留卫星影像的原始色彩与纹理。" },
  { label: "制图卫星", value: cartographicSatellite, description: "提亮暗部，略收饱和度，方便叠加高程设色。" },
  {
    label: "鲜明",
    value: { lift: .2, detail: 1, satelliteContrast: 1.15, satelliteSaturation: 1.25 },
    description: "增强色彩和反差，突出地表纹理。",
  },
  {
    label: "柔和",
    value: { lift: .45, detail: .7, satelliteContrast: .9, satelliteSaturation: .7 },
    description: "降低反差与饱和度，让色彩和纹理更柔和。",
  },
] satisfies { label: string; value: SatelliteSettings; description: string }[];

const satelliteSliders = [
  { key: "satelliteContrast", label: "对比度", min: .8, max: 1.8 },
  { key: "satelliteSaturation", label: "饱和度", min: 0, max: 2 },
  { key: "lift", label: "暗部提亮", min: 0, max: 1 },
  { key: "detail", label: "影像纹理", min: 0, max: 1 },
] as const;

const shadeLevels = [
  { label: "关", value: { shade: 0, landform: 0 } },
  { label: "柔和", value: { shade: .3, landform: .2 } },
  { label: "自然", value: { shade: initialAtlas.shade, landform: initialAtlas.landform } },
  { label: "立体", value: { shade: .82, landform: .75 } },
];

const hillshadeSliders = [
  { key: "altitude", label: "太阳高度", values: [10, 18, 25, 32, 40, 49, 58, 67, 76, 85] },
  { key: "shade", label: "山影强度", values: [0, .12, .22, .3, .42, .54, .65, .74, .82, 1] },
  { key: "landform", label: "脊谷明暗", values: [0, .1, .2, .32, .45, .55, .65, .75, .88, 1] },
] as const;

type AdjustmentProps = {
  group: string;
  atlas: AtlasSettings;
  onChange: (settings: Partial<AtlasSettings>) => void;
};

function AdjustmentChoices<T>({
  label, options, selected, onChange,
}: {
  label: string;
  options: readonly { label: string; value: T }[];
  selected?: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.adjustmentChoices} role="group" aria-label={label}>
      {options.map(option => (
        <button key={option.label} type="button" aria-pressed={selected === option.value}
          onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SatelliteAdjustments({
  group, atlas, onChange, modeNote,
}: AdjustmentProps & { modeNote?: string }) {
  const preset = satellitePresets.find(({ value }) =>
    satelliteSliders.every(({ key }) => value[key] === atlas[key]));
  const hint = modeNote ?? preset?.description ?? "当前使用自定义调色。";

  return (
    <section className={styles.inspectorQuickBlock} aria-label="卫星调色">
        <div className={styles.inspectorQuickLabel}>卫星调色</div>
        <AdjustmentChoices label="卫星调色预设" options={satellitePresets}
          selected={preset?.value} onChange={onChange} />
      <AdvancedSettings group={group} label="卫星调色高级设置">
        <p role="status">{hint}</p>
          {satelliteSliders.map(({ key, label, min, max }) => (
            <label key={key}>{label} {Math.round(atlas[key] * 100)}%
              <input type="range" aria-label={label} min={min} max={max} step=".05" value={atlas[key]}
                onChange={event => onChange({ [key]: Number(event.target.value) })} />
            </label>
          ))}
      </AdvancedSettings>
    </section>
  );
}

const lightKeySteps = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 } as const;

function normalizeAngle(degrees: number) {
  return (Math.round(degrees) % 360 + 360) % 360;
}

function LightDirectionDial({
  azimuth, enabled, onChange,
}: {
  azimuth: number;
  enabled: boolean;
  onChange: (angle: number) => void;
}) {
  function updateFromPointer(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - (bounds.left + bounds.width / 2);
    const y = event.clientY - (bounds.top + bounds.height / 2);
    if (Math.hypot(x, y) < 9) return;
    onChange(normalizeAngle(Math.atan2(x, -y) * 180 / Math.PI));
  }

  return (
    <div className={styles.lightDirectionRow}>
      <div className={styles.lightDial} role="slider" tabIndex={0} aria-label="光源方位"
        aria-valuemin={0} aria-valuemax={359} aria-valuenow={azimuth} aria-valuetext={`${azimuth}°，正北为 0°`}
        data-light-enabled={enabled}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          updateFromPointer(event);
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) updateFromPointer(event);
        }}
        onPointerUp={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) updateFromPointer(event);
        }}
        onKeyDown={event => {
          if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            onChange(event.key === "Home" ? 0 : 359);
          } else if (Object.hasOwn(lightKeySteps, event.key)) {
            event.preventDefault();
            const delta = lightKeySteps[event.key as keyof typeof lightKeySteps] * (event.shiftKey ? 15 : 1);
            onChange(normalizeAngle(azimuth + delta));
          }
        }}>
        <span className={styles.lightDialFace} aria-hidden="true" />
        <span className={styles.lightDialNorth} aria-hidden="true">北</span>
        <span className={styles.lightDialRotor} aria-hidden="true"
          style={{ "--light-azimuth": `${azimuth}deg` } as CSSProperties}>
          <span className={styles.lightDialBeam} />
          <span className={styles.lightDialLamp}><Flashlight size={17} /></span>
        </span>
        <Mountain className={styles.lightDialTerrain} size={24} aria-hidden="true" />
      </div>
      <div className={styles.lightDirectionReadout}>
        <span>光源方位 <strong>{azimuth}°</strong></span>
        <small>点击圆盘或拖动手电筒</small>
      </div>
    </div>
  );
}

export function HillshadeAdjustments({ group, atlas, onChange }: AdjustmentProps) {
  const level = atlas.shade === 0 ? shadeLevels[0]
    : shadeLevels.find(({ value }) => value.shade === atlas.shade && value.landform === atlas.landform);
  const azimuth = normalizeAngle(atlas.azimuth);

  return (
    <section className={styles.hillshadeControls} aria-label="山体阴影">
      <div className={styles.inspectorQuickLabel}>山体阴影</div>
      <AdjustmentChoices label="山影档位" options={shadeLevels} selected={level?.value}
        onChange={value => onChange(value.shade === 0 ? { ...value, soloShade: false } : value)} />
      <LightDirectionDial azimuth={azimuth} enabled={atlas.shade > 0} onChange={angle => {
        if (atlas.shade === 0) onChange({ ...shadeLevels[2].value, azimuth: angle });
        else if (angle !== azimuth) onChange({ azimuth: angle });
      }} />
      <AdvancedSettings group={group} label="山体阴影高级设置">
        <InspectorSwitch label="单看山体阴影" checked={atlas.soloShade} disabled={atlas.shade === 0 && !atlas.soloShade}
          onChange={soloShade => onChange({ soloShade })} />
        {hillshadeSliders.map(({ key, label, values }) => (
          <SteppedAdjustment key={key} label={label} levels={values} value={atlas[key]}
            format={value => key === "altitude" ? `${value}°` : `${Math.round(value * 100)}%`}
            onChange={value => onChange(key === "shade" && value === 0 ? { shade: 0, soloShade: false } : { [key]: value })} />
        ))}
      </AdvancedSettings>
    </section>
  );
}
