import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createRenderer, type Renderer } from "./renderer.ts";
import type { Scene, SceneItem } from "./scene.ts";
import { Stamp } from "../components/common.tsx";

export interface Hall3DHandle { go(view: string): void; setAuto(auto: boolean): void }
interface Props { scene: Scene; label: string; onUserInput?(): void; onAutoChange?(auto: boolean): void; onFocusSport(code: string): void; onUnavailable(): void }

export const Hall3D = forwardRef<Hall3DHandle, Props>(function Hall3D(props, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [hover, setHover] = useState<SceneItem | null>(null);
  const [pinned, setPinned] = useState<SceneItem | null>(null);

  useEffect(() => {
    let live: Renderer | null = null;
    // Canvas labels use the mono face, so wait for it before the first frame.
    const created = createRenderer(canvas.current!, {
      onHover: setHover,
      onPick: setPinned,
      onUserInput: () => latest.current.onUserInput?.(),
      onAutoChange: (a) => latest.current.onAutoChange?.(a),
    });
    if (!created) { latest.current.onUnavailable(); return; }
    live = renderer.current = created;
    created.setScene(latest.current.scene);
    latest.current.onAutoChange?.(created.isAuto());
    return () => { live?.destroy(); renderer.current = null; };
  }, []);
  useEffect(() => { renderer.current?.setScene(props.scene); }, [props.scene]);
  useImperativeHandle(ref, () => ({ go: (v) => renderer.current?.go(v), setAuto: (a) => renderer.current?.setAuto(a) }), []);

  const chosen = pinned ?? hover;
  const shown = chosen ? props.scene.items.find((i) => i.key === chosen.key) : undefined;
  return (
    <>
      <canvas ref={canvas} tabIndex={0} role="img" data-testid="stage3d"
        aria-label={`3D model. ${props.label} Drag to rotate, scroll to zoom. Arrow keys rotate, plus and minus zoom, 0 resets. The 2D plan shows the same fitting.`} />
      {shown && (
        <div className="pick" role="status">
          <strong>{shown.name}</strong> · {shown.variantName}<br />
          <span className="mono small">{shown.l} × {shown.w} m{shown.derived ? " (footprint is a team estimate)" : ""}</span><br />
          <Stamp verdict={shown.verdict} />
          {shown.ghost && <p className="small">Fixed installation: only if the owner allows it.</p>}
          <p className="small">{shown.note}</p>
          {pinned && (
            <div className="row">
              <button type="button" onClick={() => props.onFocusSport(shown.code)}>Show reasons</button>
              <button type="button" onClick={() => { setPinned(null); renderer.current?.unpin(); }}>Close</button>
            </div>
          )}
        </div>
      )}
    </>
  );
});
