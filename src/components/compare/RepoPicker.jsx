import { useEffect, useMemo, useRef, useState } from 'react';
import { searchRepos } from '../../services/github';
import { parseRepoInput } from '../../lib/validators';
import { extractRepoPair } from '../../lib/compare';
import { num } from '../../lib/format';

/**
 * One search box that fills two slots. Type to search GitHub + your library,
 * paste two links (or "a/b vs c/d") to fill both at once, arrow keys + Enter to pick.
 */
export default function RepoPicker({ a, b, onChange, library = [], similar = [], similarFor, disabled }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const boxRef = useRef(null);

  const slot = !a ? 'a' : !b ? 'b' : null;
  const q = text.trim();

  // debounced GitHub search
  useEffect(() => {
    if (q.length < 2 || extractRepoPair(q).length === 2) { setRemote([]); setSearching(false); return undefined; }
    const ac = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      searchRepos(`${q} in:name`, { perPage: 6, signal: ac.signal })
        .then((items) => setRemote(items))
        .catch(() => setRemote([]))
        .finally(() => setSearching(false));
    }, 320);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q]);

  // close on outside click
  useEffect(() => {
    const onDoc = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const taken = new Set([a, b].filter(Boolean).map((x) => x.toLowerCase()));

  const sections = useMemo(() => {
    const out = [];
    const direct = parseRepoInput(q);
    if (direct && !taken.has(`${direct.owner}/${direct.name}`.toLowerCase())) {
      out.push({ title: 'Use this', items: [{ fullName: `${direct.owner}/${direct.name}`, description: 'Press Enter to add', direct: true }] });
    }
    const lq = q.toLowerCase();
    const lib = library
      .filter((r) => !taken.has(r.fullName.toLowerCase()))
      .filter((r) => !lq || `${r.fullName} ${r.description || ''}`.toLowerCase().includes(lq))
      .slice(0, q ? 4 : 5);
    if (!q && slot === 'b' && similar.length) {
      out.push({ title: `Similar to ${similarFor}`, items: similar.filter((r) => !taken.has(r.fullName.toLowerCase())).slice(0, 5) });
    }
    if (lib.length) out.push({ title: 'Your library', items: lib });
    const libSet = new Set(lib.map((r) => r.fullName.toLowerCase()));
    const gh = remote.filter((r) => !taken.has(r.fullName.toLowerCase()) && !libSet.has(r.fullName.toLowerCase()));
    if (q && gh.length) out.push({ title: 'GitHub', items: gh });
    return out;
  }, [q, library, remote, similar, similarFor, slot, a, b]); // eslint-disable-line react-hooks/exhaustive-deps

  const flat = sections.flatMap((s) => s.items);
  useEffect(() => { setActive(0); }, [q, sections.length]);

  function fill(fullName) {
    const next = { a, b };
    if (!next.a) next.a = fullName;
    else next.b = fullName;
    setText('');
    setRemote([]);
    onChange(next);
    if (!next.b) requestAnimationFrame(() => inputRef.current?.focus());
    else setOpen(false);
  }

  function commitText(value) {
    const pair = extractRepoPair(value);
    if (pair.length === 2 && !a && !b) {
      setText('');
      setOpen(false);
      onChange({ a: pair[0], b: pair[1] });
      return true;
    }
    if (pair.length >= 1) {
      fill(pair[0]);
      return true;
    }
    return false;
  }

  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(flat.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[active] && open) fill(flat[active].fullName);
      else commitText(text);
    } else if (e.key === 'Backspace' && !text) {
      if (b) onChange({ a, b: null });
      else if (a) onChange({ a: null, b: null });
    }
  }

  function onPaste(e) {
    const pasted = e.clipboardData.getData('text');
    if (extractRepoPair(pasted).length >= 1) {
      e.preventDefault();
      commitText(pasted);
    }
  }

  const clear = (side) => {
    onChange(side === 'a' ? { a: null, b } : { a, b: null });
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <div className={`picker${open && slot ? ' open' : ''}`} ref={boxRef}>
      <div className="picker-row" onClick={() => inputRef.current?.focus()}>
        <Token side="a" value={a} onClear={() => clear('a')} disabled={disabled} />
        <span className="picker-vs mono">vs</span>
        <Token side="b" value={b} onClear={() => clear('b')} disabled={disabled} />
        {slot && (
          <input
            ref={inputRef}
            className="picker-input mono"
            value={text}
            disabled={disabled}
            placeholder={slot === 'a' ? 'Search a repo, or paste two links…' : 'Pick the challenger…'}
            aria-label={slot === 'a' ? 'First repository' : 'Second repository'}
            aria-expanded={open}
            aria-autocomplete="list"
            onChange={(e) => { setText(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKey}
            onPaste={onPaste}
          />
        )}
        {a && b && (
          <button type="button" className="chip picker-swap" onClick={(e) => { e.stopPropagation(); onChange({ a: b, b: a }); }} disabled={disabled} title="Swap sides">
            ⇄ swap
          </button>
        )}
      </div>

      {open && slot && (flat.length > 0 || searching) && (
        <div className="picker-menu" role="listbox">
          {sections.map((s) => (
            <div key={s.title} className="picker-sec">
              <span className="picker-sec-title mono">{s.title}</span>
              {s.items.map((r) => {
                const idx = flat.indexOf(r);
                return (
                  <button
                    type="button"
                    key={`${s.title}:${r.fullName}`}
                    role="option"
                    aria-selected={idx === active}
                    className={`picker-opt${idx === active ? ' act' : ''}`}
                    onMouseEnter={() => setActive(idx)}
                    onClick={() => fill(r.fullName)}
                  >
                    {r.avatar ? <img src={r.avatar} alt="" /> : <span className="picker-dot" />}
                    <span className="picker-opt-main">
                      <span className="mono">{r.fullName}</span>
                      {r.description && <small>{r.description}</small>}
                    </span>
                    {r.stars != null && <span className="mono muted">★ {num(r.stars)}</span>}
                  </button>
                );
              })}
            </div>
          ))}
          {searching && <span className="picker-sec-title mono">searching GitHub…</span>}
        </div>
      )}
    </div>
  );
}

function Token({ side, value, onClear, disabled }) {
  if (!value) return <span className={`picker-slot empty ${side}`}>{side.toUpperCase()}</span>;
  const [owner, name] = value.split('/');
  return (
    <span className={`picker-slot ${side}`}>
      <img src={`https://github.com/${owner}.png?size=40`} alt="" />
      <span className="mono"><span className="muted">{owner}/</span>{name}</span>
      {!disabled && (
        <button type="button" aria-label={`Remove ${value}`} onClick={(e) => { e.stopPropagation(); onClear(); }}>×</button>
      )}
    </span>
  );
}
