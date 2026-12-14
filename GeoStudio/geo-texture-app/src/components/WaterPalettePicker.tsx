import { useId, useRef, useState } from "react";
import { hydroPalettes, waterColor, type WaterStyle } from "../lib/atlas-water";
import styles from "./MapSelector.module.css";

const paletteIds = Object.keys(hydroPalettes) as (keyof typeof hydroPalettes)[];
function WaterSwatch({ color }: { color: string }) {
  return <span className={styles.rampSwatch} style={{ backgroundColor: color }} aria-hidden="true" />;
}

export default function WaterPalettePicker({
  water, onChange,
}: {
  water: WaterStyle;
  onChange: (update: (current: WaterStyle) => WaterStyle) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const editorId = useId();
  const [showEditor, setShowEditor] = useState(false);
  const activeName = water.palette === "custom" ? "自定义" : hydroPalettes[water.palette].name;
  const color = waterColor(water);

  function choosePreset(palette: keyof typeof hydroPalettes) {
    onChange(current => ({ ...current, palette }));
    if (menu.current) menu.current.open = false;
    summary.current?.focus({ preventScroll: true });
  }

  return (
    <div className={styles.rampPicker}>
      <details ref={menu} onToggle={event => {
        if (!event.currentTarget.open) setShowEditor(false);
      }}>
        <summary ref={summary} aria-label={`水域配色，当前为${activeName}`}>
          <span className={styles.rampChoice}>
            <span>水域配色 · {activeName}</span>
            <WaterSwatch color={color} />
          </span>
        </summary>
        <div className={styles.rampOptions} role="group" aria-label="水域配色预设">
          <button type="button" className={styles.rampCustomOption} aria-expanded={showEditor} aria-controls={editorId}
            onClick={event => {
              event.currentTarget.parentElement?.scrollTo({ top: 0 });
              if (!showEditor) onChange(current => ({ ...current, palette: "custom", customColor: current.customColor ?? waterColor(current) }));
              setShowEditor(!showEditor);
            }}>自定义水域颜色</button>
          {showEditor ? <div id={editorId} className={styles.rampEditorContent}>
            <label className={styles.waterColor}>水域主色
              <input type="color" value={color} onInput={event => {
                const customColor = event.currentTarget.value;
                onChange(current => ({ ...current, palette: "custom", customColor }));
              }} />
            </label>
          </div> : paletteIds.map(id => (
            <button key={id} type="button" className={styles.rampChoice} aria-pressed={water.palette === id}
              onClick={() => choosePreset(id)}>
              <span>{hydroPalettes[id].name}</span>
              <WaterSwatch color={hydroPalettes[id].color} />
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}
