import type { CSSProperties } from "react";
import { LOGO_MARK, SCENE, SCENE_HEIGHT, svgUri } from "./art.ts";

const LABEL = "Stick figures playing minigolf, billiards, boule, archery, casting, disc golf and shooting sports";

/** Top band: the logo, then stick figures playing the Center P sports (as in the Streamlit prototype). */
export function Banner() {
  return (
    <div className="banner">
      <div className="brand"><img src={svgUri(LOGO_MARK)} alt="" width={44} height={44} /><span>Center P<br /><em>Match</em></span></div>
      <div className="scene" role="img" aria-label={LABEL}>
        {SCENE.map((p) => (
          <img key={p.part} className={p.row} src={svgUri(p.svg)} alt="" width={p.width} height={SCENE_HEIGHT}
            style={{ "--s": p.scale, "--tilt": `${p.tilt}deg` } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}
