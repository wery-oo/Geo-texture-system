"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import styles from "./MapSelector.module.css";
import { Map as MapIcon, RefreshCw, Square } from "lucide-react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import type { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, Polygon } from "geojson";
import AdminAreaPanel from "./AdminAreaPanel";
import type { AdminArea } from "../lib/admin-boundaries";
import { buildTerrainCut, isTerrainFootprint, normalizeTerrainFootprint, type TerrainFootprint } from "../lib/terrain-footprint";
import { getThicknessRange } from "../lib/section-thickness";
import { loadSelectionVectors, waterCredit } from "../lib/hydro-data";
import { getSelectionDem, mapzenTerrariumUrl, surfaceGrids } from "../lib/surface-dem";
import { createGlobeAtmosphere } from "../lib/orbital-globe";
import { demElevationRange, demSampling, demSamplingLabel, minimumDemReliefMeters } from "../lib/dem-processing";
import { buildEsriImagery, type ImageryTileProgress } from "../lib/esri-imagery";
import { rockMaterials, rockTextureForLithology, type RockMaterialId } from "../lib/rock-materials";
import TerrainBlock3D, {
  type SurfaceTextureOption,
  type TerrainBlockData,
  type TerrainLayer,
  type TerrainWaterFeature,
} from "./TerrainBlock3D";

interface MacrostratUnit {
  name?: string;
  best_int_name?: string;
  lith?: string;
  color?: string;
}

interface OverpassCoordinate {
  lat: number;
  lon: number;
}

interface OverpassElement {
  type: "way" | "relation";
  id: number;
  tags?: Record<string, string>;
  geometry?: OverpassCoordinate[];
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

type GeographicPoint = { lng: number; lat: number };
type SelectionMouseEvent = { lngLat: GeographicPoint };

interface SelectionMapEvents {
  (type: "style.load" | "idle", listener: () => void): unknown;
  (type: "mousedown" | "mousemove" | "mouseup", listener: (event: SelectionMouseEvent) => void): unknown;
  (type: "click", layer: string, listener: (event: { features?: Array<{ properties: Record<string, unknown> }> }) => void): unknown;
}

export type SelectionMap = Omit<mapboxgl.Map | MapLibreMap, "getSource" | "on" | "off" | "queryTerrainElevation"> & {
  getSource(id: string): unknown;
  on: SelectionMapEvents;
  off: SelectionMapEvents;
  queryTerrainElevation(position: [number, number], options?: { exaggerated: boolean }): number | null | undefined;
};

const fallbackAgeColors = {
  quaternary: "#FFFF4D",
  cretaceous: "#80FF4D",
  jurassic: "#66FF99",
  triassic: "#66FFCC",
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function setMapCursor(mapInstance: SelectionMap, cursor: string) {
  const canvas = mapInstance.getCanvas();
  if (canvas) canvas.style.cursor = cursor;
}

const selectionSourceId = "terrain-block-selection-source";
const selectionFillLayerId = "terrain-block-selection-fill";
const selectionOutlineLayerId = "terrain-block-selection-outline";
const maxSatelliteTextureSize = 1280;
const minSatelliteTextureSize = 320;
const defaultSurfaceTextureStyle = "bag326/cluwjr06f002o01pphuck9mrm";
const defaultGridBaseTextureStyle = "mapbox/outdoors-v12";
const openMapPreview = process.env.NODE_ENV === "development";
const mapboxToken = openMapPreview ? undefined : process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
const globeMinZoom = (width: number, height: number) =>
  clamp(Math.log2(Math.min(width, height) / 192), 0, 4);
const chinaStartCenters: Array<[number, number]> = [
  [116.4074, 39.9042],
  [121.4737, 31.2304],
  [113.2644, 23.1291],
  [104.0665, 30.5728],
  [108.9398, 34.3416],
  [114.3055, 30.5928],
  [120.1551, 30.2741],
  [118.7969, 32.0603],
  [106.5516, 29.563],
  [102.8329, 24.8801],
  [87.6168, 43.8256],
  [91.1322, 29.6604],
  [126.6424, 45.7567],
  [111.751, 40.8415],
  [117.1201, 36.6512],
  [112.9388, 28.2282],
  [119.2965, 26.0745],
  [101.7782, 36.6171],
];

const defaultTerrainLayers: TerrainLayer[] = [
  { name: "表层覆盖物", color: "#ad8d66", lithology: "表层沉积物", rockBasis: "schematic" },
  { name: "砂岩（示意）", color: "#ab8056", lithology: "砂岩", rockMaterial: "Sandstone", rockBasis: "schematic" },
  { name: "灰岩（示意）", color: "#96938b", lithology: "灰岩", rockMaterial: "Limestone", rockBasis: "schematic" },
  { name: "基底岩面（示意）", color: "#746d64", rockBasis: "schematic" },
];
const schematicGeology = { layers: defaultTerrainLayers, geologyEvidence: "unavailable" } as const;

const taishanRegionalLayers: TerrainLayer[] = [
  defaultTerrainLayers[0],
  { name: "花岗岩", color: "#a98472", lithology: "花岗岩", rockMaterial: "Granite", rockBasis: "inferred" },
  { name: "闪长岩", color: "#777c7b", lithology: "闪长岩", rockMaterial: "Diorite", rockBasis: "inferred" },
  { name: "片麻岩", color: "#625d6b", lithology: "片麻岩", rockMaterial: "Gneiss", rockBasis: "inferred" },
];

// Macrostrat /units（真实地层柱）单元结构
interface MacrostratColumnUnit {
  unit_name?: string;
  Fm?: string;
  Gp?: string;
  t_age?: number;
  b_age?: number;
  min_thick?: number;
  max_thick?: number;
  color?: string;
  lith?: Array<{ name?: string; group?: string; type?: string; class?: string }>;
}

// 岩性关键字 → 图例贴图 / 中文名 / 颜色
const lithTextureTable: Array<[string, { file: string; name: string; color: string }]> = [
  ["travertine", { file: "legend_15_massively_bedded_limestone.png", name: "钙华", color: "#cdb88c" }],
  ["limestone", { file: "legend_15_massively_bedded_limestone.png", name: "灰岩", color: "#8fb6c9" }],
  ["carbonate", { file: "legend_15_massively_bedded_limestone.png", name: "碳酸盐岩", color: "#9fc0cf" }],
  ["dolomite", { file: "legend_19_dolomite.png", name: "白云岩", color: "#c9b79b" }],
  ["chalk", { file: "legend_22_chalk.png", name: "白垩", color: "#e6e6da" }],
  ["arkose", { file: "legend_08_massive_sandstone.png", name: "长石砂岩", color: "#a78968" }],
  ["feldspathic sandstone", { file: "legend_08_massive_sandstone.png", name: "长石砂岩", color: "#a78968" }],
  ["sandstone", { file: "legend_08_massive_sandstone.png", name: "砂岩", color: "#c8a165" }],
  ["siltstone", { file: "legend_12_thin_bedded_or_shaly_sandstone.png", name: "粉砂岩", color: "#b59e78" }],
  ["conglomerate", { file: "legend_07_conglomerate.png", name: "砾岩", color: "#a98b6b" }],
  ["breccia", { file: "legend_40_breccia.png", name: "角砾岩", color: "#9c7e63" }],
  ["shale", { file: "legend_25_shale.png", name: "页岩", color: "#6b7b6b" }],
  ["mudstone", { file: "legend_25_shale.png", name: "泥岩", color: "#7a7a6e" }],
  ["claystone", { file: "legend_28_clay.png", name: "黏土岩", color: "#7a7466" }],
  ["clay", { file: "legend_28_clay.png", name: "黏土", color: "#7a7466" }],
  ["coal", { file: "legend_31_coal.png", name: "煤", color: "#23211f" }],
  ["chert", { file: "legend_18_bedded_chert.png", name: "燧石", color: "#9aa0a6" }],
  ["gypsum", { file: "legend_37_gypsum.png", name: "石膏", color: "#e2d7c0" }],
  ["anhydrite", { file: "legend_37_gypsum.png", name: "硬石膏", color: "#d1cebe" }],
  ["evaporite", { file: "legend_37_gypsum.png", name: "蒸发岩", color: "#ddd2bf" }],
  ["salt", { file: "legend_38_salt.png", name: "盐岩", color: "#e8e2d2" }],
  ["sand", { file: "legend_02_sand.png", name: "砂", color: "#e0c48a" }],
  ["gravel", { file: "legend_03_gravel_and_stratified_drift.png", name: "砂砾", color: "#c9b08a" }],
  ["basalt", { file: "legend_52_basaltic_flows.png", name: "玄武岩", color: "#46464e" }],
  ["andesite", { file: "legend_53_bedded_lava_andesitic.png", name: "安山岩", color: "#8a7a6a" }],
  ["rhyolite", { file: "legend_50_volcanic_breccia_and_tuff.png", name: "流纹岩", color: "#c9b6a0" }],
  ["obsidian", { file: "legend_52_basaltic_flows.png", name: "黑曜岩", color: "#51443f" }],
  ["pumice", { file: "legend_50_volcanic_breccia_and_tuff.png", name: "浮石", color: "#c8c3b7" }],
  ["tuff", { file: "legend_50_volcanic_breccia_and_tuff.png", name: "凝灰岩", color: "#bdb29c" }],
  ["volcanic", { file: "legend_52_basaltic_flows.png", name: "火山岩", color: "#6a5a55" }],
  ["granite", { file: "legend_55_granite.png", name: "花岗岩", color: "#d8b0a0" }],
  ["granodiorite", { file: "legend_55_granite.png", name: "花岗闪长岩", color: "#cba694" }],
  ["diorite", { file: "legend_55_granite.png", name: "闪长岩", color: "#9a8e84" }],
  ["gabbro", { file: "legend_57_massive_igneous_rock_57.png", name: "辉长岩", color: "#3e4248" }],
  ["gneiss", { file: "legend_45_gneiss.png", name: "片麻岩", color: "#b0a0b8" }],
  ["schist", { file: "legend_48_schist.png", name: "片岩", color: "#8c8c7a" }],
  ["slate", { file: "legend_27_slate.png", name: "板岩", color: "#4a4f58" }],
  ["quartzite", { file: "legend_11_quartzite.png", name: "石英岩", color: "#d8d2c0" }],
  ["marble", { file: "legend_20_marble.png", name: "大理岩", color: "#e0e0e0" }],
];

type LithologyInfo = { name: string; color: string; file?: string; family?: string };

const lithClassDefault: Partial<Record<string, LithologyInfo>> = {
  sedimentary: { file: "legend_08_massive_sandstone.png", name: "沉积岩", color: "#b0a080" },
  igneous: { file: "legend_55_granite.png", name: "火成岩", color: "#6a5f5a" },
  metamorphic: { file: "legend_45_gneiss.png", name: "变质岩", color: "#8a8a92" },
  plutonic: { file: "legend_57_massive_igneous_rock_57.png", name: "侵入性火成岩", color: "#8e837c" },
  intrusive: { file: "legend_57_massive_igneous_rock_57.png", name: "侵入性火成岩", color: "#8e837c" },
};
const lithCategoryNames: Record<string, string> = {
  extrusive: "volcanic", "extrusive igneous": "volcanic",
  "intrusive igneous": "intrusive", "plutonic igneous": "plutonic",
  evaporites: "evaporite", evaporitic: "evaporite",
};

const unknownLithology = { name: "岩性未知", color: "#8a837c" };

function lithInfoFromName(name: string, allowEmbedded = false): LithologyInfo | undefined {
  const word = name.trim().toLowerCase().replace(/\s+/g, " ");
  const key = word.replace(/ rocks?$/, "");
  const category = Object.hasOwn(lithCategoryNames, key) ? lithCategoryNames[key] : key;
  const exact = lithTextureTable.find(([keyword]) => keyword === category)?.[1] ??
    (Object.hasOwn(lithClassDefault, category) ? lithClassDefault[category] : undefined);
  if (exact) return exact;
  const material = rockTextureForLithology(word);
  if (material?.match === "specific") {
    const label = rockMaterials[material.id].label;
    return lithTextureTable.find(([, info]) => info.name === label)?.[1] ?? { ...unknownLithology, name: label };
  }
  if (material) return { ...unknownLithology, name };
  if (allowEmbedded) return lithTextureTable.find(([keyword]) => new RegExp(`\\b${keyword}\\b`, "i").test(name))?.[1];
}

function lithInfoForUnit(unit: MacrostratColumnUnit): LithologyInfo {
  const liths = unit.lith ?? [];
  for (const lith of liths) {
    const family = [lith.group, lith.type, lith.class].find(value => value && rockTextureForLithology(value));
    const names = lith.name?.split(/[;,|\/，；]/) ?? [];
    for (const name of names) {
      const rawName = name.trim();
      if (!rawName || /^(?:unknown|unspecified|undifferentiated|unclassified|rocks?)$/i.test(rawName)) continue;
      const match = lithInfoFromName(rawName) ?? lithInfoFromName(rawName, true);
      return match ?? { ...unknownLithology, name: rawName, family };
    }
    const match = family && lithInfoFromName(family);
    if (match) return match;
  }
  return unknownLithology;
}

async function macrostratAt<T>(endpoint: string, lat: number, lng: number): Promise<T[]> {
  try {
    const response = await fetch(`https://macrostrat.org/api/v2/${endpoint}?lat=${lat}&lng=${lng}&response=long`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return [];
    const result = (await response.json())?.success?.data;
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

function surfaceBasedLayers(unit: MacrostratUnit, info: ReturnType<typeof lithInfoForUnit>): TerrainLayer[] {
  const anchor: TerrainLayer = {
    name: info === unknownLithology ? "地表地质单元" : info.name,
    color: unit.color || info.color,
    lithology: info === unknownLithology ? null : info.name,
    lithologyType: info.family,
    rockBasis: "surface",
  };
  const inferred = (name: string, color: string, rockMaterial: RockMaterialId): TerrainLayer => ({
    name, color, rockMaterial, rockBasis: "inferred",
  });
  const description = (unit.lith || "").toLowerCase();
  const cover = defaultTerrainLayers[0];
  if (/limestone|carbonate|dolomit|chalk/.test(description)) {
    return [cover, anchor, inferred("页岩（推测）", "#686662", "Shale"), defaultTerrainLayers[3]];
  }
  if (/granite|intrusive|plutonic|diorite/.test(description)) {
    return [cover, anchor, inferred("片麻岩（推测）", "#625d6b", "Gneiss"), defaultTerrainLayers[3]];
  }
  if (/metamorphic|gneiss|schist|slate/.test(description)) {
    return [cover, anchor, inferred("片岩（推测）", "#797c6b", "Schist"), inferred("片麻岩（推测）", "#625d6b", "Gneiss")];
  }
  if (/volcanic|basalt|andesite|rhyolite|tuff/.test(description)) {
    return [cover, anchor, inferred("凝灰岩（推测）", "#8e796a", "Tuff"), defaultTerrainLayers[3]];
  }
  if (/shale|mudstone|siltstone|sandstone|conglomerate/.test(description)) {
    return [cover, anchor, inferred("砂岩（推测）", "#ab8056", "Sandstone"), defaultTerrainLayers[3]];
  }
  return [cover, anchor, defaultTerrainLayers[2], defaultTerrainLayers[3]];
}

// 把 Macrostrat 真实地层柱转成自顶向下的 TerrainLayer[]（年轻在上、最老在下）。
const maxRealLayers = 14;
function buildLayersFromUnits(units: MacrostratColumnUnit[]): TerrainLayer[] | null {
  let list = units.filter(Boolean);
  if (!list.length) return null;
  list = list.slice().sort((a, b) => (Number(a.t_age) || 0) - (Number(b.t_age) || 0));
  const identified = list.map(unit => {
    const reported = lithInfoForUnit(unit);
    const named = reported === unknownLithology ? lithInfoFromName([unit.unit_name, unit.Fm].join(" "), true) : undefined;
    return { unit, info: named ?? reported, rockBasis: named ? "name" as const : undefined };
  });
  if (list.length > maxRealLayers) {
    const sampled: MacrostratColumnUnit[] = [];
    for (let i = 0; i < maxRealLayers; i++) {
      sampled.push(list[Math.round((i * (list.length - 1)) / (maxRealLayers - 1))]);
    }
    list = sampled;
  }
  return list.map((unit) => {
    const original = identified.find(item => item.unit === unit)!;
    const candidates = new Map<string, typeof original.info>();
    if (original.info === unknownLithology && unit.Fm?.trim()) {
      for (const other of identified) {
        if (other.unit.Fm === unit.Fm && rockTextureForLithology(other.info.name)?.match === "specific") {
          candidates.set(other.info.name, other.info);
        }
      }
    }
    const inferred = candidates.size === 1 ? candidates.values().next().value : undefined;
    const info = inferred ?? original.info;
    const baseName = unit.unit_name || unit.Fm || unit.Gp || info.name;
    const age = unit.t_age != null && unit.b_age != null ? ` ${unit.t_age}-${unit.b_age}Ma` : "";
    return {
      name: `${baseName}·${info.name}${age}`,
      color: unit.color || info.color,
      textureFile: info.file,
      lithology: info === unknownLithology ? null : info.name,
      lithologyType: info.family,
      rockBasis: inferred ? "inferred" : original.rockBasis,
      macrostratThickness: getThicknessRange(unit.min_thick, unit.max_thick),
    };
  });
}

const geologicAgeNames: Record<string, string> = {
  "holocene": "全新世",
  "pleistocene": "更新世",
  "pliocene": "上新世",
  "miocene": "中新世",
  "oligocene": "渐新世",
  "eocene": "始新世",
  "paleocene": "古新世",
  "quaternary": "第四纪",
  "neogene": "新近纪",
  "paleogene": "古近纪",
  "tertiary": "第三纪",
  "cretaceous": "白垩纪",
  "jurassic": "侏罗纪",
  "triassic": "三叠纪",
  "permian": "二叠纪",
  "carboniferous": "石炭纪",
  "pennsylvanian": "宾夕法尼亚亚纪",
  "mississippian": "密西西比亚纪",
  "devonian": "泥盆纪",
  "silurian": "志留纪",
  "ordovician": "奥陶纪",
  "cambrian": "寒武纪",
  "proterozoic": "元古宙",
  "archean": "太古宙",
  "hadean": "冥古宙",
  "precambrian": "前寒武纪",
  "cenozoic": "新生代",
  "mesozoic": "中生代",
  "paleozoic": "古生代",
};

const geologicAgeModifiers: Record<string, string> = {
  "early": "早",
  "middle": "中",
  "late": "晚",
  "lower": "下",
  "upper": "上",
};

function asStageName(name: string, modifier: string) {
  if (modifier === "lower" || modifier === "middle" || modifier === "upper") {
    if (name.endsWith("纪")) return `${name.slice(0, -1)}统`;
    if (name.endsWith("世")) return `${name.slice(0, -1)}统`;
  }

  if (name.endsWith("纪")) return `${name.slice(0, -1)}世`;
  return name;
}

function localizeGeologicPart(part: string) {
  const trimmed = part.trim();
  const lower = trimmed.toLowerCase();
  if (geologicAgeNames[lower]) return geologicAgeNames[lower];

  const modifierMatch = lower.match(/^(early|middle|late|lower|upper)\s+(.+)$/);
  if (modifierMatch) {
    const [, modifier, baseName] = modifierMatch;
    const localizedBase = geologicAgeNames[baseName];
    if (localizedBase) return `${geologicAgeModifiers[modifier]}${asStageName(localizedBase, modifier)}`;
  }

  return trimmed;
}

function localizeGeologicName(name?: string) {
  if (!name) return "地表单元";

  return name
    .split(/\s*[/,;]\s*|\s+-\s+/)
    .map(localizeGeologicPart)
    .filter(Boolean)
    .join(" / ");
}

const createSelectionFeature = (start: GeographicPoint, end: GeographicPoint): Feature<Polygon> => {
  const west = Math.min(start.lng, end.lng);
  const east = Math.max(start.lng, end.lng);
  const south = Math.min(start.lat, end.lat);
  const north = Math.max(start.lat, end.lat);

  return {
    type: "Feature",
    properties: {},
    geometry: {
      type: "Polygon",
      coordinates: [[
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ]],
    },
  };
};

function mercatorY(lat: number) {
  const clampedLat = Math.min(Math.max(lat, -85.05112878), 85.05112878);
  return Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360));
}

function getSatelliteTextureSize(bounds: TerrainBlockData["bounds"]) {
  const xSpan = Math.max(Math.abs(((bounds.east - bounds.west) * Math.PI) / 180), 0.000001);
  const ySpan = Math.max(Math.abs(mercatorY(bounds.north) - mercatorY(bounds.south)), 0.000001);
  const aspect = xSpan / ySpan;

  if (aspect >= 1) {
    return {
      width: maxSatelliteTextureSize,
      height: Math.round(Math.min(Math.max(maxSatelliteTextureSize / aspect, minSatelliteTextureSize), maxSatelliteTextureSize)),
    };
  }

  return {
    width: Math.round(Math.min(Math.max(maxSatelliteTextureSize * aspect, minSatelliteTextureSize), maxSatelliteTextureSize)),
    height: maxSatelliteTextureSize,
  };
}

function buildMapboxStaticTextureUrl(bounds: TerrainBlockData["bounds"], token?: string, stylePath = defaultSurfaceTextureStyle) {
  if (!token) return undefined;

  const { width, height } = getSatelliteTextureSize(bounds);
  const bbox = `[${bounds.west},${bounds.south},${bounds.east},${bounds.north}]`;
  const normalizedStylePath = stylePath.replace(/^mapbox:\/\/styles\//, "").replace(/^\/+|\/+$/g, "");
  const params = new URLSearchParams({ access_token: token });

  return `https://api.mapbox.com/styles/v1/${normalizedStylePath}/static/${bbox}/${width}x${height}@2x?${params.toString()}`;
}

function getRandomChinaStartView() {
  const [lng, lat] = chinaStartCenters[Math.floor(Math.random() * chinaStartCenters.length)];
  const lngJitter = (Math.random() - 0.5) * 0.7;
  const latJitter = (Math.random() - 0.5) * 0.5;

  return {
    center: [lng + lngJitter, lat + latJitter] as [number, number],
    zoom: 8.8 + Math.random() * 2.2,
  };
}

function toLngLatLine(geometry?: OverpassCoordinate[]) {
  return geometry
    ?.filter((point) => Number.isFinite(point.lon) && Number.isFinite(point.lat))
    .map((point): [number, number] => [point.lon, point.lat]) ?? [];
}

function closeRing(line: Array<[number, number]>) {
  if (line.length < 3) return line;
  const first = line[0];
  const last = line[line.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return line;
  return [...line, first];
}

function isClosedLine(line: Array<[number, number]>) {
  if (line.length < 4) return false;
  const first = line[0];
  const last = line[line.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

function overpassElementToWaterFeature(element: OverpassElement): TerrainWaterFeature | null {
  if (element.type !== "way") return null;

  const line = toLngLatLine(element.geometry);
  if (line.length < 2) return null;

  if (isClosedLine(line)) {
    const ring = closeRing(line);
    return ring.length >= 4
      ? { source: "osm", geometry: { type: "Polygon", coordinates: [ring] } }
      : null;
  }

  return { source: "osm", geometry: { type: "LineString", coordinates: line } };
}

async function fetchOsmWaterFeatures(bounds: TerrainBlockData["bounds"]): Promise<TerrainWaterFeature[]> {
  const bbox = `${bounds.south},${bounds.west},${bounds.north},${bounds.east}`;
  const query = `
    [out:json][timeout:18];
    (
      way["natural"="water"](${bbox});
      way["landuse"="reservoir"](${bbox});
      way["landuse"="basin"](${bbox});
      way["water"](${bbox});
      way["waterway"~"river|stream|canal|ditch"](${bbox});
    );
    out geom;
  `;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];

  const signal = AbortSignal.timeout(6000);
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: query,
        signal,
      });
      if (!response.ok) continue;

      const data = await response.json() as OverpassResponse;
      const seen = new Set<string>();
      return (data.elements ?? []).reduce<TerrainWaterFeature[]>((features, element) => {
        const feature = overpassElementToWaterFeature(element);
        if (!feature) return features;

        const key = `${element.type}:${element.id}`;
        if (seen.has(key)) return features;
        seen.add(key);
        features.push(feature);
        return features;
      }, []);
    } catch {
      // Try the next public Overpass mirror.
    }
  }

  return [];
}

type MapTool = "rectangle" | "admin" | null;

interface MapSelectorProps {
  onSelectArea: () => void;
}

export default function MapSelector({ onSelectArea }: MapSelectorProps) {
  const [mapTool, setMapTool] = useState<MapTool>(null);
  const [returnToMap, setReturnToMap] = useState(true);
  const adminOpen = mapTool === "admin";
  const isSelectingBlock = mapTool === "rectangle";
  const [isRenderingBlock, setIsRenderingBlock] = useState(false);
  const [imageryProgress, setImageryProgress] = useState<ImageryTileProgress>();
  const [terrainError, setTerrainError] = useState("");
  const terrainRequest = useRef(0);
  const imageryRequest = useRef<AbortController | null>(null);
  useEffect(() => () => imageryRequest.current?.abort(), []);
  const [terrainBlock, setTerrainBlock] = useState<TerrainBlockData | null>(null);
  const [mapError, setMapError] = useState(openMapPreview || mapboxToken?.startsWith("pk.") ? "" : "请配置 Mapbox 公开令牌。");
  const [mapReady, setMapReady] = useState(false);
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<SelectionMap | null>(null);
  const rectangleStart = useRef<GeographicPoint | null>(null);

  useEffect(() => {
    const container = mapContainer.current;
    if (!container || (!openMapPreview && !mapboxToken?.startsWith("pk."))) return;
    let disposed = false;
    let previewMap: MapLibreMap | undefined;
    const mapResize = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (width && height) {
        map.current?.resize();
        previewMap?.setMinZoom(globeMinZoom(width, height));
      }
    });
    async function openMap(container: HTMLDivElement) {
      const startView = getRandomChinaStartView();
      if (openMapPreview) {
        const { Map, NavigationControl } = await import("maplibre-gl");
        if (disposed) return;
        const libreMap = new Map({
          container, ...startView, minZoom: globeMinZoom(container.clientWidth, container.clientHeight),
          style: "https://tiles.openfreemap.org/styles/liberty",
        });
        previewMap = libreMap;
        map.current = libreMap;
        libreMap.addControl(new NavigationControl(), "top-right");
        libreMap.on("style.load", () => {
          libreMap.setProjection({ type: ["interpolate", ["linear"], ["zoom"], 5, "vertical-perspective", 6, "mercator"] });
        });
        libreMap.on("error", () => {
          if (!libreMap.getStyle()?.sources) setMapError("OpenFreeMap 底图读取失败，请检查网络后刷新。");
        });
        libreMap.on("load", () => {
          setMapError("");
          libreMap.addSource("mapzen-terrain", {
            type: "raster-dem", tiles: [`${mapzenTerrariumUrl}/{z}/{x}/{y}.png`],
            tileSize: 256, maxzoom: 15, encoding: "terrarium",
            attribution: '<a href="https://registry.opendata.aws/terrain-tiles/">Mapzen Terrain Tiles</a>',
          });
          const labelLayer = libreMap.getStyle().layers.find(layer => layer.type === "line" || layer.type === "symbol");
          libreMap.addLayer({
            id: "mapzen-hillshade", type: "hillshade", source: "mapzen-terrain",
            paint: { "hillshade-exaggeration": 0.4, "hillshade-shadow-color": "#414c38" },
          }, labelLayer?.id);
          libreMap.setTerrain({ source: "mapzen-terrain", exaggeration: 1 });
          libreMap.addLayer(createGlobeAtmosphere());
        });
      } else {
        const mapInstance = new mapboxgl.Map({
          container, ...startView, style: `mapbox://styles/${defaultGridBaseTextureStyle}`, accessToken: mapboxToken,
        });
        map.current = mapInstance;
        mapInstance.addControl(new mapboxgl.NavigationControl(), "top-right");
        mapInstance.on("error", ({ error }) => {
          const { status, url } = error as Error & { status?: number; url?: string };
          if ((status === 401 || status === 403) && url?.startsWith("https://api.mapbox.com/")) {
            setMapError(`Mapbox 拒绝了地图访问（HTTP ${status}）。请检查账号和公开令牌。`);
          } else if (!mapInstance.getStyle()) {
            setMapError("Mapbox 底图读取失败，请检查网络后刷新。");
          }
        });
        mapInstance.on("load", () => {
          mapInstance.addSource("mapbox-dem", { type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 14 });
          mapInstance.setTerrain({ source: "mapbox-dem", exaggeration: 1 });
        });
      }
      mapResize.observe(container);
      setMapReady(true);
    }
    void openMap(container).catch(() => {
      if (!disposed) setMapError("地图初始化失败，请刷新后重试。");
    });
    return () => {
      disposed = true;
      mapResize.disconnect();
      map.current?.remove();
      map.current = null;
    };
  }, []);

  const ensureSelectionLayers = useCallback(() => {
    if (!map.current) return;
    if (map.current.getSource(selectionSourceId) && map.current.getLayer(selectionFillLayerId) && map.current.getLayer(selectionOutlineLayerId)) return;
    if (!map.current.isStyleLoaded()) return;

    if (!map.current.getSource(selectionSourceId)) {
      map.current.addSource(selectionSourceId, {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });
    }

    if (!map.current.getLayer(selectionFillLayerId)) {
      map.current.addLayer({
        id: selectionFillLayerId,
        type: "fill",
        source: selectionSourceId,
        paint: {
          "fill-color": "#38bdf8",
          "fill-opacity": 0.22,
        },
      });
    }

    if (!map.current.getLayer(selectionOutlineLayerId)) {
      map.current.addLayer({
        id: selectionOutlineLayerId,
        type: "line",
        source: selectionSourceId,
        paint: {
          "line-color": "#0f172a",
          "line-width": 2,
          "line-dasharray": [1.5, 1],
        },
      });
    }
  }, []);

  const updateSelectionRectangle = useCallback((feature: Feature<Polygon>) => {
    if (!map.current) return;
    const source = map.current.getSource(selectionSourceId) as mapboxgl.GeoJSONSource | undefined;
    source?.setData(feature);
  }, []);

  const inferTerrainLayers = useCallback(async (bounds: TerrainBlockData["bounds"]): Promise<
    Pick<TerrainBlockData, "layers" | "geologyEvidence" | "surfaceLithology" | "geologyLocation">
  > => {
    const height = bounds.north - bounds.south;
    const width = bounds.east - bounds.west;
    const point = (a: number, b: number) => ({ lat: bounds.south + height * a, lng: bounds.west + width * b });
    const center = point(.5, .5);
    const query = async (location: typeof center) => {
      const { lat, lng } = location;
      const [column, surface] = await Promise.all([
        macrostratAt<MacrostratColumnUnit>("units", lat, lng),
        macrostratAt<MacrostratUnit>("geologic_units/map", lat, lng),
      ]);
      return { location, column, surface };
    };
    const midpoint = await query(center);
    const centeredLayers = buildLayersFromUnits(midpoint.column);
    if (centeredLayers) return { layers: centeredLayers, geologyEvidence: "column", geologyLocation: center };

    const nearby = await Promise.all([query(point(.25, .25)), query(point(.75, .75))]);
    for (const item of nearby) {
      const layers = buildLayersFromUnits(item.column);
      if (layers) return { layers, geologyEvidence: "column", geologyLocation: { ...item.location, nearby: true } };
    }

    if (Math.abs(center.lat - 36.255) <= .025 && Math.abs(center.lng - 117.102) <= .035 &&
        height <= .10 && width <= .10) {
      return { layers: taishanRegionalLayers, geologyEvidence: "regional", geologyLocation: center };
    }

    const located = [midpoint, ...nearby].find(item => item.surface.some(unit => unit?.lith?.trim()));
    const unit = located?.surface.find(record => record?.lith?.trim());
    if (!located || !unit) return schematicGeology;
    const info = lithInfoForUnit({ lith: [{ name: unit.lith }] });
    return {
      layers: surfaceBasedLayers(unit, info),
      geologyEvidence: "surface",
      surfaceLithology: info === unknownLithology ? undefined : info.name,
      geologyLocation: { ...located.location, nearby: located !== midpoint },
    };
  }, []);

  const buildTerrainBlock = useCallback(async (start: GeographicPoint, end: GeographicPoint,
    admin?: { footprint: TerrainFootprint; source: string }) => {
    const request = ++terrainRequest.current;
    imageryRequest.current?.abort();
    const imageryController = new AbortController();
    imageryRequest.current = imageryController;
    const mapInstance = map.current;
    setIsRenderingBlock(true);
    setImageryProgress(undefined);
    setTerrainError("");
    setTerrainBlock(null);

    // Paint the status before synchronous boundary and elevation sampling.
    await new Promise<void>(resolve => {
      const timeout = window.setTimeout(resolve, 100);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        window.clearTimeout(timeout);
        resolve();
      }));
    });
    if (imageryController.signal.aborted) return;

    const west = Math.min(start.lng, end.lng);
    const east = Math.max(start.lng, end.lng);
    const south = Math.min(start.lat, end.lat);
    const north = Math.max(start.lat, end.lat);
    const bounds = { west, south, east, north };
    const { rows, cols } = demSampling(bounds);
    let terrainCut: ReturnType<typeof buildTerrainCut> | undefined;
    if (admin) {
      try { terrainCut = buildTerrainCut(admin.footprint, rows, cols); }
      catch (error) {
        setTerrainError(error instanceof Error ? error.message : "区界裁切失败。");
        setIsRenderingBlock(false);
        return;
      }
    }
    const preview = Array.from({ length: rows }, (_, row) =>
      Array.from({ length: cols }, (_, col) => mapInstance?.queryTerrainElevation([
        west + (east - west) * col / (cols - 1), north - (north - south) * row / (rows - 1),
      ], { exaggerated: false }) ?? NaN),
    );
    const token = mapboxToken;
    const [geology, hydrography, esriImagery, demResult] = await Promise.all([
      inferTerrainLayers(bounds),
      loadSelectionVectors(bounds,AbortSignal.timeout(12000))
        .then(({ water, urban, settlements })=>({features:water,urban,settlements,source:waterCredit}))
        .catch(async()=>{
          const features=await fetchOsmWaterFeatures(bounds);
          return {features,urban:undefined,settlements:undefined,source:features.length ? "© OpenStreetMap contributors · 内陆水系，海域数据未取得" : "水域数据未取得"};
        }),
      buildEsriImagery(bounds, getSatelliteTextureSize(bounds), {
        maxZoom: 16,
        minZoom: admin ? 0 : undefined,
        signal: imageryController.signal,
        report: progress => {
          if (request === terrainRequest.current) setImageryProgress(progress);
        },
      }).catch(() => undefined),
      getSelectionDem(bounds, rows, cols, token, admin ? { retryCoarserOnError: true } : undefined),
    ]);
    if (request !== terrainRequest.current) return;

    const elevations = demResult?.elevations ?? preview;
    const stats = demResult?.stats ?? demElevationRange(elevations);
    if (!stats || stats.relief < minimumDemReliefMeters) {
      setTerrainError(stats
        ? "这个选区的 DEM 高差不足 1 米，无法生成有可辨起伏的地块。请重新框选含坡地的范围。"
        : "这个选区没有完整可用的 DEM。请放大地图，待地形瓦片加载后重新框选。");
      setIsRenderingBlock(false);
      return;
    }
    const mapboxSurfaceTextureUrl = buildMapboxStaticTextureUrl(
      bounds,
      token,
      process.env.NEXT_PUBLIC_MAPBOX_SURFACE_STYLE,
    );
    const surfaceTextures: SurfaceTextureOption[] = [
      ...(esriImagery?.url ? [{
        id: "esri",
        label: "Esri",
        url: esriImagery.url,
        attribution: "Esri, Maxar, Earthstar Geographics, and the GIS User Community",
        provider: "esri" as const,
      }] : []),
      ...(mapboxSurfaceTextureUrl ? [{
        id: "mapbox",
        label: "Mapbox",
        url: mapboxSurfaceTextureUrl,
        attribution: "© Mapbox © OpenStreetMap © Maxar",
        provider: "mapbox" as const,
      }] : []),
    ];
    const defaultSurfaceTexture = surfaceTextures[0];

    const surfaceGrid = demResult?.grid;
    const block: TerrainBlockData = {
      elevations,
      demAttribution: `DEM: ${demResult?.source ?? (openMapPreview ? "Mapzen 预览瓦片" : "Mapbox 预览瓦片")} · ${demSamplingLabel(bounds, rows, cols)}`,
      bounds,
      footprint: admin?.footprint,
      footprintSource: admin?.source,
      terrainCut,
      minElevation: stats.minElevation,
      maxElevation: stats.maxElevation,
      ...geology,
      surfaceTextureUrl: defaultSurfaceTexture?.url,
      surfaceTextureLabel: defaultSurfaceTexture ? "地表卫星贴图" : undefined,
      surfaceAttribution: defaultSurfaceTexture?.attribution,
      surfaceTextures,
      esriTileProgress: esriImagery?.progress,
      waterFeatures:hydrography.features, waterSource:hydrography.source,
      urban:hydrography.urban,
      settlements:hydrography.settlements,
    };
    if (surfaceGrid) surfaceGrids.set(block,surfaceGrid);
    setTerrainBlock(block);
    setReturnToMap(false);
    setIsRenderingBlock(false);
  }, [inferTerrainLayers, setReturnToMap]);

  const buildAdminTerrainBlock = useCallback((area: AdminArea) => {
    if (area.geometry.type === "Point") return;
    const { west, south, east, north } = area.bounds;
    const footprint = normalizeTerrainFootprint(area.geometry, area.bounds);
    if (!isTerrainFootprint(footprint)) throw Error("区界过于复杂或坐标有误，可分区后再生成地块。");
    const start = { lng: west, lat: south };
    const end = { lng: east, lat: north };
    ensureSelectionLayers();
    const selection = map.current?.getSource(selectionSourceId) as mapboxgl.GeoJSONSource | undefined;
    selection?.setData({ type: "Feature", geometry: area.geometry, properties: {} });
    void buildTerrainBlock(start, end, { footprint, source: [area.source, area.sourceLicense].filter(Boolean).join(" · ") });
  }, [buildTerrainBlock, ensureSelectionLayers]);

  useEffect(() => {
    if (!map.current) return;
    const currentMap = map.current;

    if (!isSelectingBlock) {
      setMapCursor(currentMap, "");
      return;
    }

    setMapCursor(currentMap, "crosshair");

    const handleMouseDown = (event: SelectionMouseEvent) => {
      ensureSelectionLayers();
      rectangleStart.current = event.lngLat;
      currentMap.dragPan.disable();
      updateSelectionRectangle(createSelectionFeature(event.lngLat, event.lngLat));
    };

    const handleMouseMove = (event: SelectionMouseEvent) => {
      if (!rectangleStart.current) return;
      updateSelectionRectangle(createSelectionFeature(rectangleStart.current, event.lngLat));
    };

    const handleMouseUp = (event: SelectionMouseEvent) => {
      if (!rectangleStart.current) return;
      const start = rectangleStart.current;
      rectangleStart.current = null;
      currentMap.dragPan.enable();
      setMapCursor(currentMap, "");
      setMapTool(null);
      ensureSelectionLayers();
      updateSelectionRectangle(createSelectionFeature(start, event.lngLat));
      void buildTerrainBlock(start, event.lngLat);
    };

    currentMap.on("mousedown", handleMouseDown);
    currentMap.on("mousemove", handleMouseMove);
    currentMap.on("mouseup", handleMouseUp);

    return () => {
      currentMap.off("mousedown", handleMouseDown);
      currentMap.off("mousemove", handleMouseMove);
      currentMap.off("mouseup", handleMouseUp);
      rectangleStart.current = null;
      currentMap.dragPan.enable();
      setMapCursor(currentMap, "");
    };
  }, [buildTerrainBlock, ensureSelectionLayers, isSelectingBlock, setMapTool, updateSelectionRectangle]);

  const terrainWorkspaceOpen = Boolean(terrainBlock) && !isRenderingBlock && !returnToMap;
  const coverage = imageryProgress && imageryProgress.total > 0 ? imageryProgress : undefined;

  const selectMapTool = (tool: "rectangle" | "admin") => {
    setMapTool(current => current === tool ? null : tool);
    onSelectArea();
  };

  return (
    <div className={`${styles.container} ${terrainWorkspaceOpen ? styles.fullTerrain : ""}`}>
      <div className={styles.mapWorkspace} hidden={terrainWorkspaceOpen}>
      <div className={styles.mapArea}>
        {/* Actual Map Container */}
        <div ref={mapContainer} className={styles.mapCanvas} />
        {mapError && <p className={styles.mapError} role="status">{mapError}</p>}
        <div className={styles.selectionTools} role="group" aria-label="选区方式">
          <button type="button" disabled={!mapReady || Boolean(mapError)} aria-pressed={isSelectingBlock} onClick={() => selectMapTool("rectangle")}>
            <Square size={18} aria-hidden="true" /> 框选 3D 地块
          </button>
          <button type="button" disabled={!mapReady && !mapError} aria-expanded={adminOpen} aria-controls="admin-area-panel"
            onClick={() => selectMapTool("admin")}>
            <MapIcon size={18} aria-hidden="true" /> 按行政区选
          </button>
        </div>
        {isSelectingBlock && <p className={styles.drawingHint} role="status">在地图上拖动，框出 3D 地块范围。</p>}
        <AdminAreaPanel open={adminOpen} mapRef={map} onClose={() => setMapTool(null)}
          onCreateTerrainBlock={buildAdminTerrainBlock} creatingTerrainBlock={isRenderingBlock} />
        {isRenderingBlock && (
          <div className={styles.mapStatus}>
            <div className={styles.mapStatusHeading}>
              <RefreshCw size={14} className={styles.spin} aria-hidden="true" />
              <span role="status">{imageryProgress?.stage === "repairing"
                ? "正在用低一级影像补图…" : imageryProgress?.stage === "done"
                ? "正在生成 3D 地块…" : "正在加载卫星影像…"}</span>
            </div>
            <progress className={styles.imageryProgress} aria-label="卫星影像覆盖进度"
              value={coverage?.loaded} max={coverage?.total ?? 1} />
            {coverage && (
              <span className={styles.mapStatusCount}>
                已覆盖 {coverage.loaded} / {coverage.total} 张
                {coverage.filled > 0 && ` · 已补 ${coverage.filled} 张`}
                {coverage.stage === "done" && coverage.total > coverage.loaded &&
                  ` · 缺 ${coverage.total - coverage.loaded} 张`}
              </span>
            )}
          </div>
        )}
        {terrainError && <div className={styles.mapStatus} role="alert">{terrainError}</div>}
      </div>
      </div>

      <div className={styles.terrainPage} hidden={!terrainWorkspaceOpen}>
        {terrainBlock && !isRenderingBlock && (
          <TerrainBlock3D data={terrainBlock} onReturnToMap={() => setReturnToMap(true)} />
        )}
      </div>
    </div>
  );
}
