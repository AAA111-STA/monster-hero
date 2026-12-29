import React from 'react';
import type { BasemapId } from '../types';

export type TitleStyleId =
  | 'classic_center'
  | 'editorial_left'
  | 'double_rule'
  | 'floating_badge'
  | 'dark_banner'
  | 'minimal_caption';

export type NorthStyle =
  | 'classic_split'
  | 'compass_rose'
  | 'rose_8'
  | 'double_academic'
  | 'circle_north'
  | 'circle_cross'
  | 'double_ring'
  | 'minimal_chevron'
  | 'slender_needle'
  | 'star8'
  | 'badge_n'
  | 'hollow_spear';

export type NorthFrameStyle = 'box' | 'rounded' | 'none';

export type ScaleStyle =
  | 'alternating'
  | 'double_alternating'
  | 'segments'
  | 'bar_with_sub'
  | 'hollow_bar'
  | 'single_division'
  | 'stepped_line'
  | 'tick_cross'
  | 'minimal_hairline';

export type ScaleUnit = 'auto' | 'km' | 'm' | 'mi';
export type ScaleLabelPos = 'top' | 'bottom';

export type LegendStyleId =
  | 'classic_box'
  | 'double_frame'
  | 'modern_card'
  | 'minimal_clean'
  | 'horizontal_bar'
  | 'dark_glass';

export type LegendSwatchShape = 'rect' | 'rounded' | 'circle' | 'line';

export type InsetStyleId =
  | 'china_outline'
  | 'regional_zoom'
  | 'satellite_globe'
  | 'minimal_crosshair'
  | 'dark_radar'
  | 'double_border_atlas';

export type GraticuleStyleId =
  | 'double_neatline'
  | 'zebra_border'
  | 'outer_ticks_only'
  | 'cross_markers'
  | 'single_minimal'
  | 'corner_brackets'
  | 'no_frame';

export type CoordFormat = 'dd' | 'dms' | 'dm' | 'signed' | 'plain' | 'chinese';
export type GraticuleSides = 'all' | 'tl' | 'bl' | 'tb_l' | 'four' | 'tr' | 'br';

export type FontPairId = 'journal_cn_en' | 'times_serif' | 'arial_sans' | 'yahei_arial' | 'simhei_arial';

export interface StyleOption<T extends string> {
  id: T;
  labelZh: string;
  labelEn: string;
}

export const TITLE_STYLES: StyleOption<TitleStyleId>[] = [
  { id: 'classic_center', labelZh: '期刊居中', labelEn: 'Classic Center' },
  { id: 'editorial_left', labelZh: '学术左栏', labelEn: 'Editorial Left' },
  { id: 'double_rule', labelZh: '双线眉标', labelEn: 'Double Rule' },
  { id: 'floating_badge', labelZh: '图内浮牌', labelEn: 'Floating Card' },
  { id: 'dark_banner', labelZh: '深色通栏', labelEn: 'Dark Banner' },
  { id: 'minimal_caption', labelZh: '单行眉注', labelEn: 'Inline Caption' },
];

export const NORTH_STYLES: StyleOption<NorthStyle>[] = [
  { id: 'classic_split', labelZh: '经典黑白箭', labelEn: 'Classic Split' },
  { id: 'compass_rose', labelZh: '四向罗盘', labelEn: '4-Way Rose' },
  { id: 'rose_8', labelZh: '八向罗盘', labelEn: '8-Way Rose' },
  { id: 'double_academic', labelZh: '学术双线', labelEn: 'Academic' },
  { id: 'circle_north', labelZh: '圆环指北', labelEn: 'Ring Arrow' },
  { id: 'circle_cross', labelZh: '十字方位环', labelEn: 'Cross Ring' },
  { id: 'double_ring', labelZh: '双环精雕', labelEn: 'Double Ring' },
  { id: 'minimal_chevron', labelZh: '极简折箭', labelEn: 'Chevron' },
  { id: 'slender_needle', labelZh: '测绘细针', labelEn: 'Slender' },
  { id: 'star8', labelZh: '八角星芒', labelEn: '8-Point Star' },
  { id: 'badge_n', labelZh: '徽章指北', labelEn: 'Badge N' },
  { id: 'hollow_spear', labelZh: '镂空长矛', labelEn: 'Hollow Spear' },
];

export const SCALE_STYLES: StyleOption<ScaleStyle>[] = [
  { id: 'alternating', labelZh: '黑白交替条', labelEn: 'Alternating' },
  { id: 'double_alternating', labelZh: '双层棋盘条', labelEn: 'Double Bar' },
  { id: 'segments', labelZh: '四段精细条', labelEn: '4-Segments' },
  { id: 'bar_with_sub', labelZh: '左侧细分条', labelEn: 'Sub-Divided' },
  { id: 'hollow_bar', labelZh: '空心细框条', labelEn: 'Hollow Bar' },
  { id: 'single_division', labelZh: '单线刻度尺', labelEn: 'Single Line' },
  { id: 'stepped_line', labelZh: '阶梯刻度线', labelEn: 'Stepped' },
  { id: 'tick_cross', labelZh: '十字穿线尺', labelEn: 'Cross Ticks' },
  { id: 'minimal_hairline', labelZh: '极简端帽线', labelEn: 'Hairline' },
];

export const LEGEND_STYLES: StyleOption<LegendStyleId>[] = [
  { id: 'classic_box', labelZh: '标准细框', labelEn: 'Classic Box' },
  { id: 'double_frame', labelZh: '双线学术框', labelEn: 'Double Frame' },
  { id: 'modern_card', labelZh: '圆角浮卡', labelEn: 'Modern Card' },
  { id: 'minimal_clean', labelZh: '极简无框', labelEn: 'Minimal' },
  { id: 'horizontal_bar', labelZh: '底部横排栏', labelEn: 'Horizontal' },
  { id: 'dark_glass', labelZh: '深色透明层', labelEn: 'Dark Glass' },
];

export const INSET_STYLES: StyleOption<InsetStyleId>[] = [
  { id: 'china_outline', labelZh: '经纬定位', labelEn: 'Coordinates' },
  { id: 'dark_radar', labelZh: '深色定位', labelEn: 'Dark locator' },
];

export const GRATICULE_STYLES: StyleOption<GraticuleStyleId>[] = [
  { id: 'double_neatline', labelZh: '标准双图廓', labelEn: 'Double Line' },
  { id: 'zebra_border', labelZh: '黑白斑马框', labelEn: 'Zebra Frame' },
  { id: 'outer_ticks_only', labelZh: '外刻度纯净', labelEn: 'Outer Ticks' },
  { id: 'cross_markers', labelZh: '十字丝交点', labelEn: 'Crosshairs' },
  { id: 'single_minimal', labelZh: '极简细单框', labelEn: 'Single Line' },
  { id: 'corner_brackets', labelZh: '四角定位框', labelEn: 'Corner Brackets' },
  { id: 'no_frame', labelZh: '无图廓满幅', labelEn: 'Frameless' },
];

export type ScaleFrameStyle = 'none' | 'box' | 'rounded';

export interface JournalThemePreset {
  id: string;
  labelZh: string;
  labelEn: string;
  width: number;
  height: number;
  size: number;
  dpi: 300 | 600;
  guidance: string;
  source: string;
  journal: string;
  paperBg: string;
  textColor: string;
  borderColor: string;
  basemap: BasemapId | 'none';
  fontPair: FontPairId;
  titleStyle: TitleStyleId;
  graticuleStyle: GraticuleStyleId;
  northStyle: NorthStyle;
  northFrame: NorthFrameStyle;
  scaleStyle: ScaleStyle;
  scaleFrame: ScaleFrameStyle;
  legendStyle: LegendStyleId;
  insetStyle: InsetStyleId;
  showInset: boolean;
  outerBorderWidth: number;
  innerBorderWidth: number;
  gridOpacity: number;
}

// The journals specify widths and acceptable lettering. Heights and the 0.2 mm
// neatline are working defaults. Keep the source with the values used in the UI.
function journalLayout(id:string, name:string, en:string, width:number, height:number, nature:boolean):JournalThemePreset{
 return {
  id,labelZh:name,labelEn:en,width,height,
  journal:nature?'Nature':'PLOS ONE',
  size:nature?6:9, dpi:nature?600:300,
  guidance:nature?'单栏 89 mm，双栏 183 mm，高度不超过 170 mm。建议 Arial 或 Helvetica，正文 5–7 pt，保留可编辑矢量文字。':'正文栏不超过 132 mm，全宽上限 190.5 mm，高度上限 222.3 mm。Arial、Times 或 Symbol，8–12 pt。提交 TIFF 或 EPS，300–600 dpi，文件不超过 10 MB，图题放正文。',
  source:nature?'https://research-figure-guide.nature.com/figures/building-and-exporting-figure-panels/':'https://journals.plos.org/plosone/s/figures',
  paperBg:'#FFFFFF',textColor:'#000000',borderColor:'#000000',basemap:'none',
  fontPair:'arial_sans',titleStyle:'classic_center',graticuleStyle:'single_minimal',
  northStyle:'classic_split',northFrame:'none',scaleStyle:'alternating',scaleFrame:'none',
  legendStyle:'minimal_clean',insetStyle:'minimal_crosshair',showInset:false,
  outerBorderWidth:0,innerBorderWidth:0.8,gridOpacity:0.22,
 };
}
export const JOURNAL_THEME_PRESETS = [
 journalLayout('nature_single','单栏','Single column',89,128,true),
 journalLayout('nature_double','双栏','Double column',183,132,true),
 journalLayout('plos_column','正文栏','Text column',132,138,false),
 journalLayout('plos_full','全宽','Full page width',190.5,140,false),
];

export function formatCoordLabel(val: number, isLon: boolean, decimals: number, fmt: CoordFormat): string {
  if(isLon && Math.abs(val)>180)val=((val+180)%360+360)%360-180;
  const abs=Math.abs(val);
  const hemi=isLon?(val<0?'W':'E'):(val<0?'S':'N');
  const d=Math.max(0,Math.min(8,Math.floor(decimals)));
  if(fmt==='chinese')return ({E:'东经',W:'西经',N:'北纬',S:'南纬'})[hemi]+abs.toFixed(d)+'°';
  if(fmt==='plain'||fmt==='signed')return (Number(val.toFixed(d))||0).toFixed(d)+(fmt==='signed'?'°':'');
  if(fmt==='dm'||fmt==='dms'){
    const unit=fmt==='dm'?60:3600;
    const places=Math.max(0,d-(fmt==='dm'?2:3));
    const factor=10**places;
    const ticks=Math.round(abs*unit*factor);
    const deg=Math.floor(ticks/(unit*factor));
    const rest=ticks%(unit*factor);
    const field=(v:number)=>(v/factor).toFixed(places).padStart(places?3+places:2,'0');
    return deg+'°'+(fmt==='dm'?field(rest)+'′':String(Math.floor(rest/(60*factor))).padStart(2,'0')+'′'+field(rest%(60*factor))+'″')+hemi;
  }
  return abs.toFixed(d)+'°'+hemi;
}

/* ==================== 12 North Arrow Vector Renderers ==================== */
// Outline the two wings together so stroke joins cannot extend just one corner.
function splitNeedle(
  cx: number,
  tip: number,
  halfWidth: number,
  base: number,
  notch: number,
  color: string,
  weight: number,
) {
  const right = `${cx},${tip} ${cx + halfWidth},${base} ${cx},${notch}`;
  const silhouette = `${right} ${cx - halfWidth},${base}`;
  return (
    <g data-needle="split">
      <polygon points={silhouette} fill="#fff" />
      <polygon points={right} fill={color} />
      <polygon points={silhouette} fill="none" stroke={color} strokeWidth={weight} strokeLinejoin="round" />
    </g>
  );
}

export function paintSplitNeedle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  tip: number,
  halfWidth: number,
  base: number,
  notch: number,
) {
  ctx.save();
  ctx.lineJoin = 'round';
  const outline = new Path2D();
  outline.moveTo(cx, tip);
  outline.lineTo(cx + halfWidth, base);
  outline.lineTo(cx, notch);
  outline.lineTo(cx - halfWidth, base);
  outline.closePath();
  const ink = ctx.fillStyle;
  ctx.fillStyle = '#fff';
  ctx.fill(outline);
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(cx, tip);
  ctx.lineTo(cx + halfWidth, base);
  ctx.lineTo(cx, notch);
  ctx.closePath();
  ctx.fill();
  ctx.stroke(outline);
  ctx.restore();
}

export function renderNorthArrowSvg(style: NorthStyle, size: number, color: string): React.ReactNode {
  const h = Math.round(size * 1.18);
  switch (style) {
    case 'compass_rose':
      return (
        <svg width={size} height={size} viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="13.5" fill="none" stroke={color} strokeWidth="1.2" />
          {splitNeedle(18, 2.5, 3.5, 18, 15.5, color, 1.05)}
          <polygon points="18,33.5 21,18 18,20.5 15,18" fill="#FFFFFF" stroke={color} strokeWidth="1.05" />
          <polygon points="2.5,18 18,15 15.5,18 18,21" fill="#FFFFFF" stroke={color} strokeWidth="1.05" />
          <polygon points="33.5,18 18,15 20.5,18 18,21" fill={color} />
          <circle cx="18" cy="18" r="2" fill="#FFFFFF" stroke={color} strokeWidth="1" />
        </svg>
      );
    case 'rose_8':
      return (
        <svg width={size} height={size} viewBox="0 0 40 40">
          <circle
            cx="20"
            cy="20"
            r="15"
            fill="none"
            stroke={color}
            strokeWidth="0.9"
            strokeDasharray="2 1.5"
          />
          <polygon
            points="20,9 22,18 31,20 22,22 20,31 18,22 9,20 18,18"
            fill="none"
            stroke={color}
            strokeWidth="0.9"
            transform="rotate(45 20 20)"
          />
          {splitNeedle(20, 2, 3.5, 20, 17, color, 1)}
          <polygon points="20,38 23,20 20,23" fill="#FFFFFF" stroke={color} strokeWidth="1" />
          <polygon points="20,38 17,20 20,23" fill={color} />
          <polygon points="38,20 20,17 23,20" fill="#FFFFFF" stroke={color} strokeWidth="1" />
          <polygon points="38,20 20,23 23,20" fill={color} />
          <polygon points="2,20 20,17 17,20" fill={color} />
          <polygon points="2,20 20,23 17,20" fill="#FFFFFF" stroke={color} strokeWidth="1" />
        </svg>
      );
    case 'double_academic':
      return (
        <svg width={size} height={h} viewBox="0 0 28 34">
          {splitNeedle(14, 2, 8, 27, 21.5, color, 1.4)}
          <line x1="5" y1="30.5" x2="23" y2="30.5" stroke={color} strokeWidth="1.6" />
          <line x1="8" y1="33" x2="20" y2="33" stroke={color} strokeWidth="1" />
        </svg>
      );
    case 'circle_north':
      return (
        <svg width={size} height={size} viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="15" fill="none" stroke={color} strokeWidth="1.6" />
          <polygon
            points="18,4.5 25,28 18,22.5 11,28"
            fill="none"
            stroke={color}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <polygon points="18,4.5 25,28 18,22.5" fill={color} />
        </svg>
      );
    case 'circle_cross':
      return (
        <svg width={size} height={size} viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="12.5" fill="none" stroke={color} strokeWidth="1.3" />
          <line x1="18" y1="2" x2="18" y2="34" stroke={color} strokeWidth="1.2" />
          <line x1="2" y1="18" x2="34" y2="18" stroke={color} strokeWidth="1.2" />
          <polygon points="18,2.5 22,12 18,10 14,12" fill={color} />
          <circle cx="18" cy="18" r="2.6" fill="#FFFFFF" stroke={color} strokeWidth="1.2" />
        </svg>
      );
    case 'double_ring':
      return (
        <svg width={size} height={size} viewBox="0 0 38 38">
          <circle cx="19" cy="19" r="16.5" fill="none" stroke={color} strokeWidth="1.5" />
          <circle cx="19" cy="19" r="13.5" fill="none" stroke={color} strokeWidth="0.8" />
          <polygon points="19,5 23.5,19 19,33 14.5,19" fill="#FFFFFF" stroke={color} strokeWidth="1.1" />
          <polygon points="19,5 23.5,19 19,19" fill={color} />
          <polygon points="19,33 14.5,19 19,19" fill={color} />
          <line x1="6" y1="19" x2="14.5" y2="19" stroke={color} strokeWidth="1" />
          <line x1="23.5" y1="19" x2="32" y2="19" stroke={color} strokeWidth="1" />
        </svg>
      );
    case 'minimal_chevron':
      return (
        <svg width={size} height={h} viewBox="0 0 24 30">
          <line x1="12" y1="27" x2="12" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <polyline
            points="5,12.5 12,3.5 19,12.5"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'slender_needle':
      return (
        <svg width={size} height={h} viewBox="0 0 24 34">
          <polygon points="12,1.5 15.5,17 12,32.5 8.5,17" fill="#FFFFFF" stroke={color} strokeWidth="1.1" />
          <polygon points="12,1.5 15.5,17 12,17" fill={color} />
          <polygon points="12,32.5 8.5,17 12,17" fill={color} />
          <line x1="5" y1="17" x2="19" y2="17" stroke={color} strokeWidth="1" />
        </svg>
      );
    case 'star8':
      return (
        <svg width={size} height={size} viewBox="0 0 36 36">
          <polygon
            points="18,2 21.5,14.5 34,18 21.5,21.5 18,34 14.5,21.5 2,18 14.5,14.5"
            fill="#FFFFFF"
            stroke={color}
            strokeWidth="1.2"
          />
          <polygon points="18,2 21.5,14.5 18,18" fill={color} />
          <polygon points="34,18 21.5,21.5 18,18" fill={color} />
          <polygon points="18,34 14.5,21.5 18,18" fill={color} />
          <polygon points="2,18 14.5,14.5 18,18" fill={color} />
        </svg>
      );
    case 'badge_n':
      return (
        <svg width={size} height={h} viewBox="0 0 28 34">
          <polygon
            points="14,2 22,12 18,12 18,29 10,29 10,12 6,12"
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <polygon points="14,2 22,12 14,12" fill={color} />
          <rect x="10" y="19" width="8" height="10" fill={color} />
        </svg>
      );
    case 'hollow_spear':
      return (
        <svg width={size} height={h} viewBox="0 0 26 34">
          <line x1="13" y1="3" x2="13" y2="32" stroke={color} strokeWidth="1.4" />
          <polygon
            points="13,2 21,16 13,12.5 5,16"
            fill="#FFFFFF"
            stroke={color}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <line x1="8" y1="27" x2="18" y2="27" stroke={color} strokeWidth="1.4" />
        </svg>
      );
    case 'classic_split':
    default:
      return (
        <svg width={size} height={h} viewBox="0 0 24 32">
          {splitNeedle(12, 2, 8, 28, 22, color, 1.35)}
        </svg>
      );
  }
}

/* ==================== 9 Scale Bar SVG Renderers ==================== */
export interface ScaleBarRenderProps {
  style: ScaleStyle;
  px: number;
  halfLabel: string;
  label: string;
  quarterLabel?: string;
  color: string;
  textColor: string;
  fontCss: string;
  fontSize: number;
  labelPos: ScaleLabelPos;
  showNumeric?: boolean;
  nominalScale?: string;
  mini?: boolean;
}

export function renderScaleBarSvg({
  style,
  px,
  halfLabel,
  label,
  color,
  textColor,
  fontCss,
  fontSize,
  labelPos,
  showNumeric,
  nominalScale,
  mini,
}: ScaleBarRenderProps): React.ReactNode {
  const padX = mini ? 4 : 8;
  const barW = mini ? 64 : px;
  const svgW = barW + padX * 2 + (mini ? 0 : 12);
  const barH = mini ? 5 : 7;
  const barY = mini ? 10 : labelPos === 'top' ? Math.max(13, fontSize + 4) : 4;
  const textY = labelPos === 'top' ? barY - 3.5 : barY + barH + Math.max(10, fontSize + 1.5);
  const numericExtra = !mini && showNumeric && nominalScale ? Math.max(12, fontSize + 3) : 0;
  const svgH = mini ? 20 : (labelPos === 'top' ? barY + barH + 5 : textY + 4) + numericExtra;
  const fSize = mini ? 7 : fontSize;

  const drawBar = () => {
    switch (style) {
      case 'double_alternating': {
        const halfH = barH / 2;
        const seg = barW / 4;
        return (
          <g>
            {[0, 1, 2, 3].map((i) => (
              <React.Fragment key={i}>
                <rect
                  x={padX + i * seg}
                  y={barY}
                  width={seg}
                  height={halfH}
                  fill={i % 2 === 0 ? color : '#FFFFFF'}
                  stroke={color}
                  strokeWidth="0.7"
                />
                <rect
                  x={padX + i * seg}
                  y={barY + halfH}
                  width={seg}
                  height={halfH}
                  fill={i % 2 === 1 ? color : '#FFFFFF'}
                  stroke={color}
                  strokeWidth="0.7"
                />
              </React.Fragment>
            ))}
          </g>
        );
      }
      case 'segments': {
        const seg = barW / 4;
        return (
          <g>
            {[0, 1, 2, 3].map((i) => (
              <rect
                key={i}
                x={padX + i * seg}
                y={barY}
                width={seg}
                height={barH}
                fill={i % 2 === 0 ? color : '#FFFFFF'}
                stroke={color}
                strokeWidth="0.8"
              />
            ))}
          </g>
        );
      }
      case 'bar_with_sub': {
        const subW = barW * 0.25;
        const subSeg = subW / 4;
        const mainSeg = (barW - subW) / 3;
        return (
          <g>
            {[0, 1, 2, 3].map((i) => (
              <rect
                key={`s${i}`}
                x={padX + i * subSeg}
                y={barY}
                width={subSeg}
                height={barH}
                fill={i % 2 === 0 ? color : '#FFFFFF'}
                stroke={color}
                strokeWidth="0.7"
              />
            ))}
            {[0, 1, 2].map((i) => (
              <rect
                key={`m${i}`}
                x={padX + subW + i * mainSeg}
                y={barY}
                width={mainSeg}
                height={barH}
                fill={i % 2 === 0 ? color : '#FFFFFF'}
                stroke={color}
                strokeWidth="0.8"
              />
            ))}
          </g>
        );
      }
      case 'hollow_bar': {
        const seg = barW / 4;
        return (
          <g>
            <rect
              x={padX}
              y={barY}
              width={barW}
              height={barH}
              fill="#FFFFFF"
              stroke={color}
              strokeWidth="1.1"
            />
            {[1, 2, 3].map((i) => (
              <line
                key={i}
                x1={padX + i * seg}
                y1={barY}
                x2={padX + i * seg}
                y2={barY + barH}
                stroke={color}
                strokeWidth="0.9"
              />
            ))}
            <line
              x1={padX}
              y1={barY + barH / 2}
              x2={padX + barW}
              y2={barY + barH / 2}
              stroke={color}
              strokeWidth="0.6"
            />
          </g>
        );
      }
      case 'single_division':
        return (
          <g stroke={color} strokeWidth="1.35" strokeLinecap="square">
            <line x1={padX} y1={barY + barH} x2={padX + barW} y2={barY + barH} />
            <line x1={padX} y1={barY} x2={padX} y2={barY + barH} />
            <line x1={padX + barW / 2} y1={barY + barH * 0.35} x2={padX + barW / 2} y2={barY + barH} />
            <line x1={padX + barW} y1={barY} x2={padX + barW} y2={barY + barH} />
          </g>
        );
      case 'stepped_line': {
        const seg = barW / 4;
        return (
          <g stroke={color} strokeWidth="1.25">
            <line x1={padX} y1={barY + barH} x2={padX + barW} y2={barY + barH} />
            {[0, 1, 2, 3, 4].map((i) => (
              <line
                key={i}
                x1={padX + i * seg}
                y1={i % 2 === 0 ? barY : barY + barH * 0.45}
                x2={padX + i * seg}
                y2={barY + barH}
              />
            ))}
          </g>
        );
      }
      case 'tick_cross': {
        const seg = barW / 4;
        const midY = barY + barH / 2;
        return (
          <g stroke={color} strokeWidth="1.25">
            <line x1={padX} y1={midY} x2={padX + barW} y2={midY} />
            {[0, 1, 2, 3, 4].map((i) => (
              <line
                key={i}
                x1={padX + i * seg}
                y1={i % 2 === 0 ? barY : barY + 1.5}
                x2={padX + i * seg}
                y2={i % 2 === 0 ? barY + barH : barY + barH - 1.5}
              />
            ))}
          </g>
        );
      }
      case 'minimal_hairline':
        return (
          <g stroke={color} strokeWidth="1.6">
            <line x1={padX} y1={barY + barH / 2} x2={padX + barW} y2={barY + barH / 2} />
            <line x1={padX} y1={barY} x2={padX} y2={barY + barH} />
            <line x1={padX + barW} y1={barY} x2={padX + barW} y2={barY + barH} />
          </g>
        );
      case 'alternating':
      default:
        return (
          <g>
            <rect
              x={padX}
              y={barY}
              width={barW / 2}
              height={barH}
              fill={color}
              stroke={color}
              strokeWidth="0.9"
            />
            <rect
              x={padX + barW / 2}
              y={barY}
              width={barW / 2}
              height={barH}
              fill="#FFFFFF"
              stroke={color}
              strokeWidth="0.9"
            />
          </g>
        );
    }
  };

  return (
    <svg
      width={svgW}
      height={svgH}
      viewBox={`0 0 ${svgW} ${svgH}`}
      style={{ display: 'block', overflow: 'visible' }}
    >
      {!mini && (
        <g fill={textColor} fontFamily={fontCss} fontSize={fSize} fontWeight="600">
          <text x={padX} y={textY} textAnchor="start">
            0
          </text>
          {style !== 'minimal_hairline' && (
            <text x={padX + barW / 2} y={textY} textAnchor="middle">
              {halfLabel}
            </text>
          )}
          <text x={padX + barW} y={textY} textAnchor="end">
            {label}
          </text>
        </g>
      )}
      {drawBar()}
      {!mini && showNumeric && nominalScale && (
        <text
          x={padX + barW / 2}
          y={svgH - 2}
          textAnchor="middle"
          fill={textColor}
          fontFamily={fontCss}
          fontSize={Math.max(8, fSize - 0.5)}
          fontWeight="600"
          opacity="0.82"
        >
          {nominalScale}
        </text>
      )}
    </svg>
  );
}

/* ==================== 6 Inset Overview Map SVG Renderers ==================== */
export interface InsetRenderProps {
  style: InsetStyleId;
  liveCenter: [number, number];
  accentColor: string;
  textColor: string;
  borderColor: string;
  insetLabel: string;
  fontCss: string;
  mini?: boolean;
}

export function renderInsetOverviewSvg({
  style,
  liveCenter,
  accentColor,
  textColor,
  borderColor,
  insetLabel,
  fontCss,
  mini,
}: InsetRenderProps): React.ReactNode {
  // Plate carrée locator. Use the real longitude and latitude without clamping to a country.
  const x = ((liveCenter[0] + 180) / 360) * 140;
  const y = ((90 - liveCenter[1]) / 180) * 70;
  const dark = style === 'dark_radar';
  const fg = dark ? '#f3f5fa' : textColor;
  return (
    <svg viewBox="0 0 156 120" width="100%" height="100%" fontFamily={fontCss} fill={fg} textAnchor="middle">
      <rect x={0} y={0} width={156} height={120} fill={dark ? '#0b1324' : 'white'} />
      <text x={78} y={12} fontSize={10} fontWeight={600}>
        {insetLabel}
      </text>
      <g transform="translate(8 20)">
        <rect width={140} height={70} fill={dark ? '#172744' : '#edf3f8'} stroke={fg} strokeWidth={0.7} />
        {[1, 2, 3, 4, 5].map((i) => (
          <line
            key={i}
            x1={(140 * i) / 6}
            x2={(140 * i) / 6}
            y2={70}
            stroke={fg}
            opacity={i === 3 ? 0.55 : 0.18}
          />
        ))}
        {[1, 2, 3].map((i) => (
          <line
            key={i}
            y1={(70 * i) / 4}
            y2={(70 * i) / 4}
            x2={140}
            stroke={fg}
            opacity={i === 2 ? 0.55 : 0.18}
          />
        ))}
        <circle cx={x} cy={y} r={4} stroke="white" fill={accentColor} />
      </g>
      <text x={78} y={107} fontSize={10}>
        {formatCoordLabel(liveCenter[0], true, 2, 'dd')} · {formatCoordLabel(liveCenter[1], false, 2, 'dd')}
      </text>
    </svg>
  );
}

export function renderTitleThumbSvg(style: TitleStyleId): React.ReactNode {
  return (
    <svg width="56" height="28" viewBox="0 0 56 28" style={{ display: 'block' }}>
      <rect
        x="0.5"
        y="0.5"
        width="55"
        height="27"
        rx="2"
        fill="rgba(148,163,184,0.08)"
        stroke="currentColor"
        strokeOpacity="0.25"
      />
      {style === 'classic_center' && (
        <>
          <rect x="13" y="7" width="30" height="4" rx="1" fill="currentColor" />
          <rect x="18" y="14" width="20" height="2.2" rx="1" fill="currentColor" opacity="0.5" />
        </>
      )}
      {style === 'editorial_left' && (
        <>
          <rect x="6" y="6" width="2.5" height="14" rx="1" fill="#38BDF8" />
          <rect x="11" y="7" width="32" height="4" rx="1" fill="currentColor" />
          <rect x="11" y="14" width="22" height="2.2" rx="1" fill="currentColor" opacity="0.5" />
        </>
      )}
      {style === 'double_rule' && (
        <>
          <line x1="6" y1="6" x2="50" y2="6" stroke="currentColor" strokeWidth="1.2" />
          <rect x="13" y="9.5" width="30" height="3.8" rx="1" fill="currentColor" />
          <line x1="6" y1="16.5" x2="50" y2="16.5" stroke="currentColor" strokeWidth="0.9" />
          <rect x="18" y="19.5" width="20" height="2" rx="1" fill="currentColor" opacity="0.5" />
        </>
      )}
      {style === 'floating_badge' && (
        <>
          <rect
            x="6"
            y="5"
            width="44"
            height="18"
            rx="3"
            fill="rgba(56,189,248,0.12)"
            stroke="#38BDF8"
            strokeWidth="1"
          />
          <rect x="13" y="9" width="30" height="3.8" rx="1" fill="currentColor" />
          <rect x="18" y="15.5" width="20" height="2" rx="1" fill="currentColor" opacity="0.55" />
        </>
      )}
      {style === 'dark_banner' && (
        <>
          <rect x="2" y="4" width="52" height="16" rx="2" fill="currentColor" opacity="0.88" />
          <rect x="12" y="8" width="32" height="3.6" rx="1" fill="#0F172A" />
          <rect x="17" y="13.8" width="22" height="2" rx="1" fill="#38BDF8" />
        </>
      )}
      {style === 'minimal_caption' && (
        <>
          <rect x="6" y="10" width="10" height="4" rx="1" fill="#38BDF8" />
          <rect x="19" y="10" width="30" height="4" rx="1" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function renderLegendThumbSvg(style: LegendStyleId): React.ReactNode {
  return (
    <svg width="56" height="28" viewBox="0 0 56 28" style={{ display: 'block' }}>
      {style === 'classic_box' && (
        <rect
          x="6"
          y="3"
          width="44"
          height="22"
          fill="rgba(148,163,184,0.08)"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      )}
      {style === 'double_frame' && (
        <>
          <rect x="4" y="2" width="48" height="24" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <rect x="6.5" y="4.5" width="43" height="19" fill="none" stroke="currentColor" strokeWidth="0.7" />
        </>
      )}
      {style === 'modern_card' && (
        <rect
          x="5"
          y="3"
          width="46"
          height="22"
          rx="4"
          fill="rgba(56,189,248,0.12)"
          stroke="currentColor"
          strokeOpacity="0.45"
        />
      )}
      {style === 'minimal_clean' && (
        <line x1="8" y1="10" x2="48" y2="10" stroke="currentColor" strokeWidth="1" opacity="0.7" />
      )}
      {style === 'horizontal_bar' && (
        <>
          <rect
            x="3"
            y="9"
            width="50"
            height="11"
            rx="2"
            fill="rgba(148,163,184,0.1)"
            stroke="currentColor"
            strokeWidth="0.9"
          />
          <rect x="7" y="13" width="5" height="3.5" fill="#38BDF8" />
          <rect x="14" y="13.5" width="9" height="2.2" fill="currentColor" opacity="0.7" />
          <rect x="28" y="13" width="5" height="3.5" fill="#10B981" />
          <rect x="35" y="13.5" width="12" height="2.2" fill="currentColor" opacity="0.7" />
        </>
      )}
      {style === 'dark_glass' && (
        <rect x="5" y="3" width="46" height="22" rx="3" fill="#0F172A" stroke="#38BDF8" strokeWidth="1" />
      )}
      {style !== 'horizontal_bar' && (
        <>
          <rect
            x="10"
            y="6"
            width="18"
            height="2.4"
            fill={style === 'dark_glass' ? '#E2E8F0' : 'currentColor'}
          />
          <rect x="10" y="12" width="6" height="3.5" fill="#38BDF8" />
          <rect
            x="19"
            y="12.6"
            width="22"
            height="2.2"
            fill={style === 'dark_glass' ? '#CBD5E1' : 'currentColor'}
            opacity="0.65"
          />
          <rect x="10" y="18" width="6" height="3.5" fill="#10B981" />
          <rect
            x="19"
            y="18.6"
            width="17"
            height="2.2"
            fill={style === 'dark_glass' ? '#CBD5E1' : 'currentColor'}
            opacity="0.65"
          />
        </>
      )}
    </svg>
  );
}

export function renderGraticuleThumbSvg(style: GraticuleStyleId): React.ReactNode {
  return (
    <svg width="56" height="32" viewBox="0 0 56 32" style={{ display: 'block' }}>
      {style === 'double_neatline' && (
        <>
          <rect x="4" y="4" width="48" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <rect x="7" y="7" width="42" height="18" fill="none" stroke="currentColor" strokeWidth="0.8" />
          <line x1="21" y1="7" x2="21" y2="25" stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.7" />
          <line x1="35" y1="7" x2="35" y2="25" stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.7" />
          <line x1="7" y1="16" x2="49" y2="16" stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.7" />
        </>
      )}
      {style === 'zebra_border' && (
        <>
          <rect x="4" y="4" width="48" height="24" fill="none" stroke="currentColor" strokeWidth="1" />
          <rect x="7" y="7" width="42" height="18" fill="none" stroke="currentColor" strokeWidth="0.8" />
          <rect x="4" y="4" width="12" height="3" fill="currentColor" />
          <rect x="28" y="4" width="12" height="3" fill="currentColor" />
          <rect x="16" y="25" width="12" height="3" fill="currentColor" />
          <rect x="40" y="25" width="12" height="3" fill="currentColor" />
          <rect x="4" y="14" width="3" height="11" fill="currentColor" />
          <rect x="49" y="7" width="3" height="11" fill="currentColor" />
        </>
      )}
      {style === 'outer_ticks_only' && (
        <>
          <rect x="7" y="6" width="42" height="20" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <line x1="18" y1="3" x2="18" y2="6" stroke="currentColor" strokeWidth="1.1" />
          <line x1="38" y1="3" x2="38" y2="6" stroke="currentColor" strokeWidth="1.1" />
          <line x1="18" y1="26" x2="18" y2="29" stroke="currentColor" strokeWidth="1.1" />
          <line x1="38" y1="26" x2="38" y2="29" stroke="currentColor" strokeWidth="1.1" />
          <line x1="4" y1="16" x2="7" y2="16" stroke="currentColor" strokeWidth="1.1" />
          <line x1="49" y1="16" x2="52" y2="16" stroke="currentColor" strokeWidth="1.1" />
        </>
      )}
      {style === 'cross_markers' && (
        <>
          <rect x="6" y="5" width="44" height="22" fill="none" stroke="currentColor" strokeWidth="1.2" />
          {[
            [18, 12],
            [38, 12],
            [18, 20],
            [38, 20],
          ].map(([cx, cy], i) => (
            <g key={i} stroke="currentColor" strokeWidth="1">
              <line x1={cx - 3} y1={cy} x2={cx + 3} y2={cy} />
              <line x1={cx} y1={cy - 3} x2={cx} y2={cy + 3} />
            </g>
          ))}
        </>
      )}
      {style === 'single_minimal' && (
        <>
          <rect x="6" y="5" width="44" height="22" fill="none" stroke="currentColor" strokeWidth="1" />
          <line x1="28" y1="5" x2="28" y2="27" stroke="currentColor" strokeOpacity="0.25" strokeWidth="0.7" />
          <line x1="6" y1="16" x2="50" y2="16" stroke="currentColor" strokeOpacity="0.25" strokeWidth="0.7" />
        </>
      )}
      {style === 'corner_brackets' && (
        <>
          <rect
            x="8"
            y="7"
            width="40"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="0.7"
          />
          <path
            d="M4,12 L4,4 L12,4 M44,4 L52,4 L52,12 M4,20 L4,28 L12,28 M44,28 L52,28 L52,20"
            fill="none"
            stroke="#38BDF8"
            strokeWidth="1.8"
          />
        </>
      )}
      {style === 'no_frame' && (
        <rect
          x="6"
          y="5"
          width="44"
          height="22"
          fill="rgba(148,163,184,0.12)"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeDasharray="3 2"
        />
      )}
    </svg>
  );
}

/* ==================== Canvas 2D Export Helpers (PNG & Print PDF) ==================== */
export function drawNorthArrowOnCanvas(
  ctx: CanvasRenderingContext2D,
  style: NorthStyle,
  cx: number,
  cy: number,
  r: number,
  color: string,
  scale: number,
  rotationDeg = 0,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  if (rotationDeg) ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (style === 'minimal_chevron') {
    ctx.lineWidth = 2 * scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, r * 0.9);
    ctx.lineTo(0, -r * 0.9);
    ctx.moveTo(-r * 0.6, -r * 0.2);
    ctx.lineTo(0, -r * 0.95);
    ctx.lineTo(r * 0.6, -r * 0.2);
    ctx.stroke();
  } else if (style === 'compass_rose' || style === 'rose_8' || style === 'star8') {
    if (style !== 'star8') {
      ctx.lineWidth = 1.1 * scale;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      ctx.stroke();
    }
    const pts = [
      [0, -r],
      [r, 0],
      [0, r],
      [-r, 0],
    ];
    pts.forEach(([px, py], idx) => {
      const ang = (idx * Math.PI) / 2;
      const sideX = Math.cos(ang) * r * 0.22;
      const sideY = Math.sin(ang) * r * 0.22;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(px, py);
      ctx.lineTo(sideX, sideY);
      ctx.closePath();
      ctx.fillStyle = idx % 2 === 0 ? color : '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 0.9 * scale;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(px, py);
      ctx.lineTo(-sideX, -sideY);
      ctx.closePath();
      ctx.fillStyle = idx % 2 === 1 ? color : '#FFFFFF';
      ctx.fill();
      ctx.stroke();
    });
  } else if (style === 'circle_north' || style === 'circle_cross' || style === 'double_ring') {
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
    ctx.stroke();
    if (style === 'double_ring') {
      ctx.lineWidth = 0.8 * scale;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (style === 'circle_cross') {
      ctx.lineWidth = 1.1 * scale;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(0, r);
      ctx.moveTo(-r, 0);
      ctx.lineTo(r, 0);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.82);
    ctx.lineTo(r * 0.44, r * 0.62);
    ctx.lineTo(0, r * 0.34);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.82);
    ctx.lineTo(-r * 0.44, r * 0.62);
    ctx.lineTo(0, r * 0.34);
    ctx.closePath();
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
  } else if (style === 'slender_needle') {
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.25, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r * 0.25, 0);
    ctx.closePath();
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.25, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.lineWidth = 1.3 * scale;
    paintSplitNeedle(ctx, 0, -r, r * 0.62, r * 0.92, r * 0.5);
    if (style === 'double_academic') {
      ctx.beginPath();
      ctx.moveTo(-r * 0.65, r * 1.08);
      ctx.lineTo(r * 0.65, r * 1.08);
      ctx.stroke();
    }
  }
  ctx.restore();
}
