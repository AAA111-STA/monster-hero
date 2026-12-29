import React, { useState } from 'react';
import { dataText, isSVG, svgDoc, type Piece } from './figureDocument';

export function FigureMapExtras({ item, apply }: { item: Piece; apply: (src: string, key: string) => void }) {
  const [key, choose] = useState('scale');
  const [width, changeWidth] = useState(''),
    [distance, changeLength] = useState('');
  const [unit, changeUnit] = useState('km');
  const [angle, rotate] = useState(0);
  const [min, lower] = useState(''),
    [max, upper] = useState('');
  const [label, rename] = useState('');
  const [start, changeStart] = useState('#2166ac'),
    [end, changeEnd] = useState('#b2182b');
  const [error, warn] = useState('');
  const add = (remove = false) => {
    try {
      const src = item.src!;
      const h = 480 / (item.ratio || 1);
      const root = svgDoc(
        isSVG(src)
          ? dataText(src)
          : '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="' +
              h +
              '" viewBox="0 0 480 ' +
              h +
              '"><image width="480" height="' +
              h +
              '" href="' +
              src +
              '"/></svg>',
      );
      const vb = root.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number);
      if (!vb || vb.length !== 4 || !(vb[2] > 0 && vb[3] > 0)) throw Error('此图缺少有效的绘图范围。');
      const prev = root.querySelector('[data-extra="' + key + '"]');
      if (!prev && remove) throw Error('此图没有手动添加的该组件。');
      prev?.remove();
      if (!remove) {
        if (root.querySelector('[data-art="' + key + '"]')) throw Error('图中已有此组件，可直接点击修改。');
        if (h < 76) throw Error('图像太窄，请先调整图源比例。');
        const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        for (const [attr, v] of Object.entries({
          x: vb[0],
          y: vb[1],
          width: vb[2],
          height: vb[3],
          viewBox: '0 0 480 ' + h,
          'data-extra': key,
        }))
          layer.setAttribute(attr, String(v));
        const y = h - 25;
        let content = '';
        if (key === 'scale') {
          const len = (480 * +distance) / +width;
          if (
            !(Number.isFinite(+width) && +width > 0 && Number.isFinite(+distance) && len >= 10 && len <= 448)
          )
            throw Error('请用同一单位填写正数，标尺长度应在图宽的 2.1% 到 93% 之间。');
          content =
            '<path d="M16 ' +
            (y - 7) +
            'v7h' +
            len +
            'v-7" stroke="#000" stroke-width="1.7" fill="none"/><text x="16" y="' +
            (y + 17) +
            '" font-size="13">0</text><text x="' +
            (16 + len) +
            '" text-anchor="' +
            (len > 378 ? 'end' : 'start') +
            '" y="' +
            (y + 17) +
            '" font-size="13">' +
            Number(distance) +
            ' ' +
            unit +
            '</text>';
        } else if (key === 'north') {
          content =
            '<g transform="rotate(' +
            angle +
            ' 453 27)"><text x="453" y="18" text-anchor="middle" font-size="14" font-weight="bold">N</text><path d="M453 20L444 45L453 39L462 45Z" stroke="#000" fill="#fff"/><path d="M453 20L444 45L453 39Z" fill="#000"/></g>';
        } else {
          if (!min.trim() || !max.trim() || !Number.isFinite(+min) || !Number.isFinite(+max) || +min >= +max)
            throw Error('请填写原图的最小值和最大值。');
          const id = 'ramp' + crypto.randomUUID();
          content =
            '<defs><linearGradient id="' +
            id +
            '"><stop stop-color="' +
            start +
            '" offset="0"/><stop stop-color="' +
            end +
            '" offset="1"/></linearGradient></defs><rect x="297" y="' +
            (y - 12) +
            '" width="164" height="12" stroke="#000" stroke-width=".5" fill="url(#' +
            id +
            ')"/><text x="297" y="' +
            (y + 16) +
            '" font-size="13">' +
            Number(min) +
            '</text><text x="461" y="' +
            (y + 16) +
            '" font-size="13" text-anchor="end">' +
            Number(max) +
            '</text><text x="379" y="' +
            (y - 18) +
            '" text-anchor="middle" font-size="14"/>';
        }
        const g = svgDoc(
          '<svg xmlns="http://www.w3.org/2000/svg"><g data-art="' +
            key +
            '" font-family="Arial,Microsoft YaHei" fill="#000">' +
            content +
            '</g></svg>',
        ).firstElementChild!;
        if (key === 'colorbar') g.lastElementChild!.textContent = label;
        layer.appendChild(g);
        root.appendChild(layer);
      }
      warn('');
      apply(
        'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root)),
        remove ? '' : key,
      );
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section>
      <details className="fig-details">
        <summary>添加比例尺、指北针或颜色条</summary>
        <div>
          <select
            aria-label="新增图面组件"
            value={key}
            onChange={(e) => {
              choose(e.target.value);
              warn('');
            }}
          >
            <option value="scale">比例尺 · 手动标定</option>
            <option value="north">指北针 · 手动方向</option>
            <option value="colorbar">颜色条 · 线性渐变</option>
          </select>
          {key === 'scale' ? (
            <>
              <small>
                仅适合已知整幅图像水平距离的地图。图中有留白、多个地图框或非均匀缩放时，请回到制图室按地理范围生成。
              </small>
              <label>
                距离单位
                <select aria-label="标定单位" value={unit} onChange={(e) => changeUnit(e.target.value)}>
                  <option>km</option>
                  <option>m</option>
                  <option>mi</option>
                </select>
              </label>
              <label>
                图像全宽
                <input
                  type="number"
                  aria-label="图像水平距离"
                  value={width}
                  onChange={(e) => changeWidth(e.target.value)}
                />
              </label>
              <label>
                标尺距离
                <input
                  type="number"
                  aria-label="标尺距离"
                  value={distance}
                  onChange={(e) => changeLength(e.target.value)}
                />
              </label>
            </>
          ) : key === 'north' ? (
            <label>
              顺时针
              <input
                type="range"
                min="-180"
                max="180"
                value={angle}
                onChange={(e) => rotate(+e.target.value)}
              />
              {angle}°
            </label>
          ) : (
            <>
              <input
                aria-label="色标标题"
                placeholder="变量与单位"
                value={label}
                maxLength={48}
                onChange={(e) => rename(e.target.value)}
              />
              <div className="fig-duo">
                <input
                  aria-label="色标最小值"
                  type="number"
                  placeholder="最小值"
                  value={min}
                  onChange={(e) => lower(e.target.value)}
                />
                <input
                  aria-label="色标最大值"
                  type="number"
                  placeholder="最大值"
                  value={max}
                  onChange={(e) => upper(e.target.value)}
                />
              </div>
              <div className="fig-duo">
                <label>
                  低值
                  <input type="color" value={start} onChange={(e) => changeStart(e.target.value)} />
                </label>
                <label>
                  高值
                  <input type="color" value={end} onChange={(e) => changeEnd(e.target.value)} />
                </label>
              </div>
              <small>色标仅作标注，需与原图的颜色和数值对应。</small>
            </>
          )}
          {error && <small role="alert">{error}</small>}
          <div className="fig-selectors">
            <button className="fig-action" onClick={() => add()}>
              添加或更新
            </button>
            <button onClick={() => add(true)}>移除手动组件</button>
          </div>
        </div>
      </details>
    </section>
  );
}
