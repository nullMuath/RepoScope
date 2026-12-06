import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { fileTone } from '../../lib/highlight';

const ROW = 26;       // px, fixed so we can window the list
const OVERSCAN = 12;  // extra rows above/below the viewport

/**
 * Virtualized tree: only the rows on screen are in the DOM, so a folder with 20k files scrolls smoothly.
 * Keyboard: ↑/↓ move, → opens / goes in, ← closes / goes to parent, Enter opens a file, Home/End jump.
 *
 * @param rows        [{ node, depth, flat? }] from flatten() or searchPaths()
 * @param expanded    Set of open folder paths
 * @param selected    the selected path
 * @param loadingDirs Set of folder paths currently loading (lazy mode)
 */
export default function FileTree({ rows, expanded, selected, loadingDirs, onToggle, onSelect, label = 'Files' }) {
  const box = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const [active, setActive] = useState(0);
  const uid = useId();

  useLayoutEffect(() => {
    const el = box.current;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // keep the active row pointing at the selection when it changes from outside
  useEffect(() => {
    const i = rows.findIndex((r) => r.node.path === selected);
    if (i >= 0) { setActive(i); scrollIntoView(i); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, rows.length]);

  useEffect(() => { if (active >= rows.length) setActive(Math.max(0, rows.length - 1)); }, [rows.length, active]);

  function scrollIntoView(i) {
    const el = box.current;
    if (!el) return;
    const top = i * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
  }
  const move = (i) => { const n = Math.max(0, Math.min(rows.length - 1, i)); setActive(n); scrollIntoView(n); };

  function activate(row) {
    if (row.node.type === 'dir' && !row.flat) onToggle(row.node);
    else onSelect(row.node);
  }

  function onKeyDown(e) {
    const row = rows[active];
    if (!row) return;
    const page = Math.max(1, Math.floor(height / ROW) - 1);
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); move(active + 1); break;
      case 'ArrowUp': e.preventDefault(); move(active - 1); break;
      case 'PageDown': e.preventDefault(); move(active + page); break;
      case 'PageUp': e.preventDefault(); move(active - page); break;
      case 'Home': e.preventDefault(); move(0); break;
      case 'End': e.preventDefault(); move(rows.length - 1); break;
      case 'ArrowRight':
        e.preventDefault();
        if (row.node.type === 'dir' && !row.flat) {
          if (!expanded.has(row.node.path)) onToggle(row.node);
          else move(active + 1);
        }
        break;
      case 'ArrowLeft': {
        e.preventDefault();
        if (row.node.type === 'dir' && expanded.has(row.node.path)) { onToggle(row.node); break; }
        // go to parent folder
        for (let i = active - 1; i >= 0; i--) if (rows[i].depth < row.depth) { move(i); break; }
        break;
      }
      case 'Enter':
      case ' ':
        e.preventDefault(); activate(row); break;
      default:
    }
  }

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN);
  const slice = rows.slice(first, last);
  const activeId = rows[active] ? `${uid}-${active}` : undefined;

  return (
    <div
      ref={box}
      className="ftree"
      role="tree"
      aria-label={label}
      tabIndex={0}
      aria-activedescendant={activeId}
      onKeyDown={onKeyDown}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: rows.length * ROW, position: 'relative' }}>
        {slice.map((row, k) => {
          const i = first + k;
          const { node, depth, flat } = row;
          const isDir = node.type === 'dir';
          const open = isDir && expanded.has(node.path);
          const loading = loadingDirs?.has(node.path);
          return (
            <div
              key={node.path}
              id={`${uid}-${i}`}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={isDir && !flat ? open : undefined}
              aria-selected={node.path === selected}
              className={`frow ${node.path === selected ? 'sel' : ''} ${i === active ? 'act' : ''} ${isDir ? 'dir' : ''}`}
              style={{ top: i * ROW, paddingLeft: 10 + depth * 14 }}
              onClick={() => { setActive(i); activate(row); }}
              title={node.path}
            >
              <span className="fico" aria-hidden="true">
                {loading
                  ? <span className="spin" style={{ width: 10, height: 10 }} />
                  : isDir
                    ? (open ? '▾' : '▸')
                    : node.type === 'submodule'
                      ? '↗'
                      : <i className="fdot" style={{ background: fileTone(node.path) || 'var(--t3)' }} />}
              </span>
              <span className={`fname-t ${isDir ? '' : 'file'}`}>{flat ? node.path : node.name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
