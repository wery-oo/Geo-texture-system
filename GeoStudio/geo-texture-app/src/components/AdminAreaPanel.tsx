"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { GeoJSONSource } from "mapbox-gl";
import type { FeatureCollection } from "geojson";
import { adminLevels, type AdminArea, type AdminGeometry } from "../lib/admin-boundaries";
import { loadAdminLibraryAreas, loadAdminLibraryIndex, type AdminLibraryRecord } from "../lib/admin-library";
import type { SelectionMap } from "./MapSelector";
import styles from "./MapSelector.module.css";

const sourceId = "administrative-areas";
const fillId = "administrative-area-fill";
const lineId = "administrative-area-line";
const pointId = "administrative-area-point";
const childLineId = "administrative-child-line";
const selectedEdgeId = "administrative-selected-edge";

type BrowseLevel = AdminArea["level"] | "all";
const libraryLevels = ["省级", "市级", "县区"] as const;
const levelLabels: Partial<Record<BrowseLevel, string>> = {
  all: "全部",
  省级: "省",
  市级: "市",
  县区: "区县",
};

function fitAreaBounds(map: SelectionMap, { west, south, east, north }: AdminArea["bounds"]) {
  if (east - west > 180) return;
  const { clientWidth, clientHeight } = map.getContainer();
  const padding = clientWidth > 720 ? { left: 405, right: 40, top: 40, bottom: 40 }
    : { left: 28, right: 40, top: 25, bottom: Math.min(clientHeight * .52, 375) };
  map.fitBounds([[west, south], [east, north]], { padding, retainPadding: false, maxZoom: 15, duration: 420 });
}

function searchAreas<T extends { name: string; code: string; aliases?: string }>(items: T[], search: string) {
  if (!search) return items;
  return items.flatMap(item => {
    const name = item.name.toLowerCase();
    const code = item.code.toLowerCase();
    if (name === search || code === search) return [{ item, rank: 0 }];
    if (name.startsWith(search) || code.startsWith(search)) return [{ item, rank: 1 }];
    if (name.includes(search)) return [{ item, rank: 2 }];
    if (item.aliases?.toLowerCase().includes(search)) return [{ item, rank: 3 }];
    return [];
  }).sort((a, b) => a.rank - b.rank).map(result => result.item);
}

interface Props {
  open: boolean;
  mapRef: RefObject<SelectionMap | null>;
  onClose: () => void;
  onCreateTerrainBlock: (area: AdminArea) => void;
  creatingTerrainBlock: boolean;
}

export default function AdminAreaPanel({ open, mapRef, onClose, onCreateTerrainBlock, creatingTerrainBlock }: Props) {
  const [imported, setImported] = useState<AdminArea[]>([]);
  const [mode, setMode] = useState<"library" | "imported">("library");
  const [library, setLibrary] = useState<{ index: AdminLibraryRecord[]; overview: AdminArea[] }>();
  const [libraryError, setLibraryError] = useState("");
  const [libraryRetry, setLibraryRetry] = useState(0);
  const [libraryGroup, setLibraryGroup] = useState<{ chunk: string; areas: AdminArea[] }>();
  const [scope, setScope] = useState("");
  const [loadingArea, setLoadingArea] = useState("");
  const areaRequest = useRef(0);
  const [level, setLevel] = useState<BrowseLevel>("省级");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const overviewCamera = useRef<{ center: [number, number]; zoom: number; bearing: number; pitch: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [notice, setNotice] = useState("");
  const index = useMemo(() => library?.index ?? [], [library]);
  const entries = useMemo(() => new Map(index.map(entry => [entry.id, entry])), [index]);
  const areas = useMemo(() => {
    if (mode === "imported") return imported;
    return [...new Map([...(library?.overview ?? []), ...(libraryGroup?.areas ?? [])].map(area => [area.id, area])).values()];
  }, [imported, library, libraryGroup, mode]);
  const selected = areas.find(area => area.id === selectedId);
  const selectedEntry = mode === "library" ? entries.get(selectedId) : undefined;
  const parentEntry = selectedEntry && entries.get(selectedEntry.parent);
  const childRecords = useMemo(() => selectedEntry ? index.filter(item => item.parent === selectedEntry.id) : [], [index, selectedEntry]);
  const children = useMemo(() => {
    if (!selected) return [];
    if (mode === "imported") return selected.code ? areas.filter(area => area.id !== selected.id && area.parentCode === selected.code) : [];
    const childIds = new Set(childRecords.map(child => child.id));
    return areas.filter(area => childIds.has(area.id));
  }, [areas, childRecords, mode, selected]);
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (mode === "imported") {
      return search ? searchAreas(imported, search) : imported.filter(item => level === "all" || item.level === level);
    }
    if (search) return searchAreas(index, search);
    return index.filter(item => item.level === level && (!scope || item.parent === scope));
  }, [imported, index, level, mode, query, scope]);
  const scopedLevels = useMemo(() => {
    return scope ? new Set(index.filter(item => item.parent === scope).map(item => item.level))
      : new Set<BrowseLevel>(["省级"]);
  }, [index, scope]);
  const levelChoices: readonly BrowseLevel[] = mode === "library"
    ? libraryLevels
    : ["all", ...adminLevels.filter(item => imported.some(area => area.level === item))];
  const canBuildBlock = Boolean(selected && selected.geometry.type !== "Point" && selected.bounds.east - selected.bounds.west <= 180 &&
    selected.bounds.north <= 85.05 && selected.bounds.south >= -85.05);
  const mapFeatures = useMemo<FeatureCollection<AdminGeometry>>(() => {
    const visible = new Set(filtered.map(item => item.id));
    const displayed = selected
      ? [selected, ...children]
      : areas.filter(area => visible.has(area.id));
    return { type: "FeatureCollection", features: displayed
      .map(area => ({ type: "Feature", id: area.id, geometry: area.geometry,
        properties: { key: area.id, kind: !selected ? "overview" : area.id === selected.id ? "selected" : "child" } })) };
  }, [areas, children, filtered, selected]);

  const choose = useCallback((area: AdminArea) => {
    setNotice("");
    setSelectedId(area.id);
    const { west, south, east, north } = area.bounds;
    const map = mapRef.current;
    if (map && !overviewCamera.current) {
      const { lng, lat } = map.getCenter();
      overviewCamera.current = { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
    }
    if (area.geometry.type === "Point") {
      map?.easeTo({ center: [west, south], zoom: Math.max(map.getZoom(), 13), duration: 300 });
    } else if (map) {
      fitAreaBounds(map, { west, south, east, north });
    }
  }, [mapRef]);

  const chooseLibrary = useCallback(async (entry: AdminLibraryRecord) => {
    const serial = ++areaRequest.current;
    setLoadingArea(entry.name);
    setNotice("");
    try {
      const group = libraryGroup?.chunk === entry.chunk ? libraryGroup :
        { chunk: entry.chunk, areas: await loadAdminLibraryAreas(entry.chunk) };
      if (serial !== areaRequest.current) return;
      const area = group.areas.find(item => item.id === entry.id);
      if (!area) throw Error("这个区划的面边界暂时无法读取。");
      const child = index.find(item => item.parent === entry.id);
      setLibraryGroup(group);
      setLevel(child?.level ?? entry.level);
      setScope(child ? entry.id : entry.parent);
      if (child) setQuery("");
      choose(area);
    } catch (error) {
      if (serial === areaRequest.current) setNotice(error instanceof Error ? error.message : "读取区界失败。");
    } finally {
      if (serial === areaRequest.current) setLoadingArea("");
    }
  }, [choose, index, libraryGroup]);

  const clearSelection = () => {
    areaRequest.current += 1;
    setLoadingArea("");
    setNotice("");
    setSelectedId("");
    setScope("");
  };

  const returnToBroaderArea = () => {
    setQuery("");
    if (parentEntry) {
      void chooseLibrary(parentEntry);
      return;
    }
    clearSelection();
    setLevel(mode === "library" ? "省级" : "all");
    if (overviewCamera.current) mapRef.current?.easeTo({ ...overviewCamera.current, duration: 420 });
    overviewCamera.current = null;
  };

  const changeBrowseLevel = (next: BrowseLevel) => {
    areaRequest.current += 1;
    setLoadingArea("");
    setLevel(next);
  };

  const switchMode = (next: "library" | "imported") => {
    if (mode === next) return;
    clearSelection();
    setMode(next);
    setLevel(next === "library" ? "省级" : "all");
    setQuery("");
  };

  useEffect(() => {
    if (!open || library) return;
    let active = true;
    void Promise.all([loadAdminLibraryIndex(), loadAdminLibraryAreas("overview")]).then(([index, overview]) => {
      if (active) setLibrary({ index, overview });
    }, () => { if (active) setLibraryError("内置区划目录暂时无法读取。"); });
    return () => { active = false; };
  }, [open, library, libraryRetry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!open || !map) return;
    const hit = (event: { features?: Array<{ properties: Record<string, unknown> }> }) => {
      const id = event.features?.[0]?.properties?.key;
      if (typeof id !== "string" || id === selected?.id) return;
      const entry = mode === "library" ? entries.get(id) : undefined;
      if (entry) void chooseLibrary(entry);
      else {
        const area = areas.find(candidate => candidate.id === id);
        if (area) choose(area);
      }
    };
    const setup = () => {
      if (map.getSource(sourceId)) return;
      if (!map.isStyleLoaded()) return;
      map.addSource(sourceId, { type: "geojson", data: mapFeatures });
      map.addLayer({ id: fillId, source: sourceId, type: "fill", filter: ["==", ["geometry-type"], "Polygon"],
        layout: { "fill-sort-key": ["match", ["get", "kind"], "child", 1, 0] }, paint: {
        "fill-color": ["match", ["get", "kind"], "overview", "#58a78a", "#f7ce67"],
        "fill-opacity": ["match", ["get", "kind"], "selected", .13, "child", .02, .09],
      } });
      map.addLayer({ id: childLineId, source: sourceId, type: "line",
        filter: ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "kind"], "child"]],
        paint: { "line-color": "#fff5db", "line-width": 1, "line-opacity": .82, "line-dasharray": [2, 2] } });
      map.addLayer({ id: selectedEdgeId, source: sourceId, type: "line",
        filter: ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "kind"], "selected"]],
        paint: { "line-color": "#273026", "line-width": 5 } });
      map.addLayer({ id: lineId, source: sourceId, type: "line",
        filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "child"]], paint: {
        "line-color": ["match", ["get", "kind"], "selected", "#ffe28b", "#4c8f7b"],
        "line-width": ["match", ["get", "kind"], "selected", 2.5, 1],
      } });
      map.addLayer({ id: pointId, source: sourceId, type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: {
        "circle-radius": ["match", ["get", "kind"], "selected", 6, 4],
        "circle-color": "#19845f", "circle-stroke-width": 1.5, "circle-stroke-color": "#ffffff",
      } });
    };
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (source) source.setData(mapFeatures);
    setup();
    map.on("style.load", setup);
    map.on("idle", setup);
    map.on("click", fillId, hit);
    map.on("click", pointId, hit);
    return () => {
      map.off("style.load", setup);
      map.off("idle", setup);
      map.off("click", fillId, hit);
      map.off("click", pointId, hit);
    };
  }, [open, mapRef, mapFeatures, areas, choose, chooseLibrary, entries, mode, selected]);

  useEffect(() => {
    if (open) return;
    const map = mapRef.current;
    if (!map) return;
    for (const id of [pointId, lineId, selectedEdgeId, childLineId, fillId]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    if (map.getSource(sourceId)) map.removeSource(sourceId);
  }, [open, mapRef]);

  async function importFiles(files: File[]) {
    if (!files.length) return;
    setImporting(true);
    setImportNotice("");
    const added: AdminArea[] = [];
    const messages: string[] = [];
    try {
      const { readAdminShapefile } = await import("../lib/admin-shapefile");
      for (const file of files) {
        try {
          const result = await readAdminShapefile(file);
          added.push(...result.areas);
          messages.push(...result.skipped);
        } catch (error) {
          messages.push(`${file.name} · ${error instanceof Error ? error.message : "无法读取 ZIP"}`);
        }
      }
      if (added.length) {
        switchMode("imported");
        setImported(current => [...new Map([...current, ...added].map(area => [area.id, area])).values()]);
        setLevel(added[0].level);
        setQuery("");
        choose(added[0]);
      }
      setImportNotice([added.length ? `已读取 ${added.length} 个区划或点位` : "导入失败", ...messages].join(" · "));
    } catch {
      setImportNotice("暂时无法加载 SHP 读取功能，请刷新页面后重试。");
    } finally {
      setImporting(false);
    }
  }

  return <aside className={styles.adminPanel} aria-label="行政区划出图" id="admin-area-panel" hidden={!open}>
    <header>
      <h3>行政区划出图</h3>
      <button type="button" className={styles.controlBtn} onClick={onClose}>关闭</button>
    </header>
    {imported.length > 0 && <div className={styles.adminActions} role="group" aria-label="区划来源">
      <button type="button" className={styles.controlBtn} aria-pressed={mode === "library"} onClick={() => switchMode("library")}>内置区划</button>
      <button type="button" className={styles.controlBtn} aria-pressed={mode === "imported"} onClick={() => switchMode("imported")}>已导入区划</button>
    </div>}
    {mode === "library" && !library && <div>
      <p role="status">{libraryError || "正在读取内置区划…"}</p>
      {libraryError && <button type="button" className={styles.controlBtn} onClick={() => { setLibraryError(""); setLibraryRetry(count => count + 1); }}>重试</button>}
    </div>}
    {(mode === "imported" || library) && <>
      <div className={styles.adminFilters}>
        <label>搜索区划<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="名称或代码" /></label>
        <fieldset className={styles.adminLevelOptions}>
          <legend>区划层级</legend>
          {levelChoices.map(item => <label key={item}>
            <input type="radio" name="admin-area-level" value={item} checked={level === item}
              disabled={mode === "library" && !scopedLevels.has(item)}
              onChange={() => changeBrowseLevel(item)} />
            {levelLabels[item] ?? item}
          </label>)}
        </fieldset>
      </div>
      {selected && <nav className={styles.adminActions} aria-label="当前浏览范围">
        <button type="button" className={styles.controlBtn} onClick={returnToBroaderArea}>
          {parentEntry ? "返回上一级" : "返回全部区划"}
        </button>
      </nav>}
      {loadingArea && <p role="status">正在读取{loadingArea}的边界…</p>}
      <div className={styles.adminMatches} role="group" aria-label="区划搜索结果">
        {filtered.slice(0, 40).map(area => <button type="button" key={area.id} aria-pressed={area.id === selectedId} onClick={() => {
          if ("chunk" in area) void chooseLibrary(area); else choose(area);
        }}><span>{area.name}</span><small>{"chunk" in area && area.parent ? `${entries.get(area.parent)?.name ?? ""} · ` : ""}{area.level}
          {"geometry" in area && area.geometry.type === "Point" ? " · 点位" : ""}</small></button>)}
        {filtered.length === 0 && <p>没有匹配的区划。</p>}
        {filtered.length > 40 && <p>还有 {filtered.length - 40} 项，可输入名称或代码缩小范围。</p>}
      </div>
    </>}
    {!selected && notice && <p role="status">{notice}</p>}
    {selected && <section className={styles.adminOutput} aria-label="当前区划">
      <h4>{selected.name}</h4>
      <p>{[selected.level, selected.code, selected.source].filter(Boolean).join(" · ")}</p>
      {selected.sourceUrl && <p><a href={selected.sourceUrl} target="_blank" rel="noreferrer">区界资料来源{selected.sourceLicense ? ` · ${selected.sourceLicense}` : ""}</a></p>}
      {childRecords.length > 0 && (scope !== selected.id || level !== childRecords[0].level || query.trim()) && <div className={styles.adminActions}>
        <button type="button" className={styles.controlBtn} onClick={() => {
          setScope(selected.id);
          setLevel(childRecords[0].level);
          setQuery("");
        }}>查看下一级区划</button>
      </div>}
      <div className={styles.adminActions}>
        <button type="button" className={styles.actionBtn} disabled={!canBuildBlock || creatingTerrainBlock || Boolean(loadingArea)}
          onClick={() => {
            setNotice("");
            try { onCreateTerrainBlock(selected); }
            catch (error) { setNotice(error instanceof Error ? error.message : "无法使用此区界生成地块。"); }
          }}>{creatingTerrainBlock ? "正在生成地块…" : "三维制作"}</button>
      </div>
      {!canBuildBlock && <p>{selected.geometry.type === "Point"
        ? "此记录只有点位，导入面边界后可生成地块。"
        : "此区划超出三维地形范围，可选择下一级区划或框选较小范围。"}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>}
    <details className={styles.adminImport}>
      <summary>导入自有 SHP</summary>
      <label>导入 SHP 压缩包
        <input type="file" accept=".zip,.shz" multiple disabled={importing} onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void importFiles(files);
        }} />
      </label>
      <p>选择含 .shp、.dbf 和 .prj 的 ZIP。</p>
    </details>
    {(importing || importNotice) && <p role="status">{importing ? "正在读取区划文件…" : importNotice}</p>}
  </aside>;
}
