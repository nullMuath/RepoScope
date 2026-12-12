import { useEffect, useRef } from 'react';

const REST = -34; // the angle in the logo, which also points at the radar

/** The logo standing on the word "Scope". The telescope follows the pointer. */
export default function HeroMark() {
  const svg = useRef(null);
  const tube = useRef(null);

  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.reduceMotion === 'true') return undefined;
    let frame = 0;
    const aim = (deg) => { if (tube.current) tube.current.style.transform = `rotate(${deg}deg)`; };
    const move = (e) => {
      if (e.pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = svg.current?.getBoundingClientRect();
        if (!r || r.bottom < 0) return;
        const dx = Math.max(40, e.clientX - (r.left + r.width / 2));
        const deg = Math.atan2(e.clientY - (r.top + r.height / 2), dx) * 180 / Math.PI;
        aim(Math.max(-58, Math.min(12, deg)));
      });
    };
    const rest = () => aim(REST);
    addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', rest);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', rest);
    };
  }, []);

  return (
    <svg ref={svg} className="hero-mark" viewBox="0 0 160 160" aria-hidden="true">
      <defs>
        <linearGradient id="hm-star" gradientUnits="userSpaceOnUse" x1="30" y1="110" x2="130" y2="50"><stop offset="0" stopColor="#3a22b8" /><stop offset=".55" stopColor="#5b3df0" /><stop offset="1" stopColor="#9b6bff" /></linearGradient>
        <linearGradient id="hm-beam"><stop offset="0" stopColor="#c9c0ff" stopOpacity=".3" /><stop offset="1" stopColor="#9b6bff" stopOpacity="0" /></linearGradient>
      </defs>
      <path className="hm-star" fill="url(#hm-star)" d="M80 2Q101.84 58.16 158 80Q101.84 101.84 80 158Q58.16 101.84 2 80Q58.16 58.16 80 2Z" />
      <path fill="#e4deff" d="M75.47 80H84.53L52.533 140H43.467ZM75.47 80H84.53L116.53 140H107.47Z" />
      <g transform="translate(80 80)">
        <g ref={tube} className="hm-tube" style={{ transform: `rotate(${REST}deg)` }}>
          <path className="hm-beam" fill="url(#hm-beam)" d="M64-21L430-95V95L64 21Z" />
          <path fill="#c9c0ff" d="M-64-10h17v20h-17z" /><path fill="#fff" d="M-48-14h67v28h-67z" /><path fill="#e4deff" d="M18-19h35v38h-35z" /><path fill="#c9c0ff" d="M52-23h12v46h-12z" />
        </g>
      </g>
      <circle cx="80" cy="80" r="7.5" fill="#5b3df0" />
    </svg>
  );
}
