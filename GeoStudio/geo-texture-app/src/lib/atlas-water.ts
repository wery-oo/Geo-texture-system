import type { TerrainBlockData, TerrainWaterFeature } from "../components/TerrainBlock3D";
import type { Position } from "geojson";

type Bounds = TerrainBlockData["bounds"];
export const hydroPalettes = {
  estuary: { name: "珠江口 · 靛海", color: "#397d92" },
  jade: { name: "北部湾 · 青瓷", color: "#78b7b0" },
  slate: { name: "鄱阳 · 烟蓝", color: "#82a5b8" },
};
export type WaterStyle = { sea: boolean; inland: boolean; palette: keyof typeof hydroPalettes | "custom"; customColor?: string };
export function waterColor(style: WaterStyle): string {
  return style.palette === "custom" ? style.customColor ?? hydroPalettes.estuary.color : hydroPalettes[style.palette].color;
}
type Kind = NonNullable<TerrainWaterFeature["kind"]>;
type Shapes = Record<Kind,Path2D[]>;
const shapes = new WeakMap<TerrainWaterFeature[], Shapes>();

function canvas(w:number,h:number) {
  const c=document.createElement("canvas"); c.width=w; c.height=h; return c;
}
// Paths use normalized plate coordinates. Rings stay grouped with their holes.
function getShapes(features:TerrainWaterFeature[],bounds:Bounds) {
  const cached=shapes.get(features);
  if(cached) return cached;
  const result:Shapes={ocean:[],lake:[],river:[],stream:[]};
  function path(lines:Position[][],close:boolean) {
    const p=new Path2D();
    for(const line of lines) {
      line.forEach(([lng,lat],i)=>{
        const x=(lng-bounds.west)/(bounds.east-bounds.west),y=(bounds.north-lat)/(bounds.north-bounds.south);
        if(i===0) p.moveTo(x,y); else p.lineTo(x,y);
      });
      if(close) p.closePath();
    }
    return p;
  }
  for(const f of features) {
    const g=f.geometry;
    const kind=f.kind ?? (g.type.includes("Polygon")?"lake":"river");
    if(g.type==="Polygon") result[kind].push(path(g.coordinates,true));
    if(g.type==="MultiPolygon") for(const polygon of g.coordinates) result[kind].push(path(polygon,true));
    if(g.type==="LineString") result[kind].push(path([g.coordinates],false));
    if(g.type==="MultiLineString") result[kind].push(path(g.coordinates,false));
  }
  shapes.set(features,result); return result;
}
function polygonMask(paths:Path2D[],w:number,h:number,color?:string) {
  const mask=canvas(w,h),ctx=mask.getContext("2d")!;
  if (color) ctx.fillStyle=color;
  ctx.scale(w,h);for(const p of paths) ctx.fill(p,"evenodd");
  return mask;
}

// Measure graphic distance to the mapped shore. The outer edge of the crop is open.
function shoreDistances(pixels: Uint8ClampedArray, w: number, h: number) {
  const dist = new Float32Array(w*h);
  for(let i=0;i<dist.length;i++) dist[i]=pixels[i*4+3]<128?0:Infinity;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=y*w+x;
    if(x) dist[i]=Math.min(dist[i],dist[i-1]+1);
    if(y) dist[i]=Math.min(dist[i],dist[i-w]+1);
    if(x&&y) dist[i]=Math.min(dist[i],dist[i-w-1]+1.414);
    if(y&&x+1<w) dist[i]=Math.min(dist[i],dist[i-w+1]+1.414);
  }
  for(let y=h-1;y>=0;y--) for(let x=w-1;x>=0;x--){
    const i=y*w+x;
    if(x+1<w) dist[i]=Math.min(dist[i],dist[i+1]+1);
    if(y+1<h) dist[i]=Math.min(dist[i],dist[i+w]+1);
    if(x+1<w&&y+1<h) dist[i]=Math.min(dist[i],dist[i+w+1]+1.414);
    if(x&&y+1<h) dist[i]=Math.min(dist[i],dist[i+w-1]+1.414);
  }
  return dist;
}

function shadeWater(mask: HTMLCanvasElement, color: string) {
  const { width, height } = mask;
  const context = mask.getContext("2d")!;
  const image = context.getImageData(0, 0, width, height);
  const distances = shoreDistances(image.data, width, height);
  const visited = new Uint8Array(distances.length);
  const queue = new Uint32Array(distances.length);
  const rgb = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
  const shortSide = Math.min(width, height);
  const minInlandDistance = Math.max(2, shortSide * 0.014);
  const transitionWidth = Math.max(1, shortSide * 0.026);
  const gradientWidth = Math.max(1, shortSide * 0.035);

  // Use each connected water area's broadest part to fade in the shading.
  for (let start = 0; start < distances.length; start++) {
    if (visited[start] || distances[start] === 0) continue;

    let end = 1;
    let maxDistance = 0;
    visited[start] = 1;
    queue[0] = start;
    for (let next = 0; next < end; next++) {
      const index = queue[next];
      const x = index % width;
      maxDistance = Math.max(maxDistance, distances[index]);
      if (x > 0) enqueue(index - 1);
      if (x < width - 1) enqueue(index + 1);
      if (index >= width) enqueue(index - width);
      if (index + width < distances.length) enqueue(index + width);
    }

    const strength = Math.max(0, Math.min(1, (maxDistance - minInlandDistance) / transitionWidth));
    for (let next = 0; next < end; next++) {
      const index = queue[next];
      const falloff = Math.exp(-(distances[index] - 1) / gradientWidth);
      const tone = strength * (0.52 * falloff - 0.28);
      const target = tone > 0 ? 255 : 0;
      const alpha = Math.abs(tone);
      for (let channel = 0; channel < 3; channel++) {
        image.data[index * 4 + channel] = rgb[channel] + (target - rgb[channel]) * alpha;
      }
    }

    function enqueue(index: number) {
      if (visited[index] || distances[index] === 0) return;
      visited[index] = 1;
      queue[end++] = index;
    }
  }
  // The high-resolution mask supplies the true edge, including island holes.
  for (let i = 0; i < distances.length; i++) {
    image.data[i * 4 + 3] = distances[i] > 0 ? 255 : 0;
  }
  context.putImageData(image, 0, 0);
}
export function drawAtlasWater(data:TerrainBlockData,style:WaterStyle,w:number,h:number,rendered:boolean) {
  const layer=canvas(w,h),ctx=layer.getContext("2d")!;
  if(!data.waterFeatures?.length || (!style.sea && !style.inland)) return layer;
  const p=getShapes(data.waterFeatures,data.bounds),color=waterColor(style);
  if(style.inland) {
    ctx.save();
    ctx.scale(w,h);
    ctx.lineCap="round";ctx.lineJoin="round";
    const pen=Math.max(w,h)/Math.sqrt(w*h)/1200;
    for(const kind of ["stream","river"] as const) {
      const width=pen*(kind==="river"?1.7:.85);
      if(!rendered) {
        ctx.strokeStyle="rgba(238,243,226,.65)";ctx.lineWidth=width+pen*.85;
        for(const line of p[kind]) ctx.stroke(line);
      }
      ctx.strokeStyle=color;ctx.lineWidth=width;
      for(const line of p[kind]) ctx.stroke(line);
    }
    ctx.restore();
  }
  const areas = [...(style.sea ? p.ocean : []), ...(style.inland ? p.lake : [])];
  if (areas.length) {
    const scale = Math.min(1, 640 / Math.max(w, h));
    const wash = polygonMask(areas, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    shadeWater(wash, color);
    const surface = polygonMask(areas, w, h, color);
    const surfaceContext = surface.getContext("2d")!;
    surfaceContext.resetTransform();
    surfaceContext.globalCompositeOperation = "source-atop";
    surfaceContext.drawImage(wash, 0, 0, w, h);
    ctx.drawImage(surface, 0, 0);
  }
  return layer;
}

export function meanSeaSurface(data:TerrainBlockData) {
  if(!data.waterFeatures?.some(f=>f.kind==="ocean")) return data;
  const grid=data.elevations,w=grid[0].length,h=grid.length;
  const paths=getShapes(data.waterFeatures,data.bounds).ocean;
  // Grid samples sit at the extent endpoints, unlike a raster's pixel centres.
  const mask=canvas(w,h),ctx=mask.getContext("2d")!;
  ctx.setTransform(w-1,0,0,h-1,.5,.5);
  for(const p of paths) ctx.fill(p,"evenodd");
  const pixels=ctx.getImageData(0,0,w,h).data;
  const elevations=grid.map((row,y)=>row.map((z,x)=>pixels[(y*w+x)*4+3]>=128?0:z));
  return {...data,elevations,minElevation:Math.min(...elevations.map(row=>Math.min(...row))),
    maxElevation:Math.max(...elevations.map(row=>Math.max(...row)))};
}
