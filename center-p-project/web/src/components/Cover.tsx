/* The cover: what Center P Match is for, before the site form. */
import { useEffect, useState, type CSSProperties } from "react";
import { PICTOGRAMS, svgUri } from "../brand/art.ts";
import { useData } from "./common.tsx";

const SLIDE_MS = 5000;
const icon = (code: string) => (PICTOGRAMS[code] ? ({ "--icon": `url("${svgUri(PICTOGRAMS[code]!)}")` } as CSSProperties) : undefined);

export function Cover({ onStart, onExample }: { onStart(): void; onExample(): void }) {
  const { data } = useData();
  // On the cover, archery opens the slideshow and pool closes it; the rest keep the data's order.
  const all = data.config.sport_order.filter((c) => data.sports[c]);
  const sports = [...all.filter((c) => c === "AR"), ...all.filter((c) => c !== "AR" && c !== "PB"), ...all.filter((c) => c === "PB")];
  return (
    <main className="cover" id="content">
      <section className="cover-hero" aria-labelledby="cover-title">
        <div className="cover-text">
          <h1 id="cover-title">What could this place become?</h1>
          <p className="cover-lead">
            Describe a hall or a site. See which precision sports could fit, how they could share the space,
            and what to check with the federations before you take the idea further.
          </p>
          <div className="cover-actions">
            <button type="button" className="cover-go" onClick={onStart}>Screen a site <span aria-hidden="true">→</span></button>
            <button type="button" className="cover-alt" onClick={onExample}>See an example</button>
          </div>
        </div>
        <SportSlides sports={sports} />
      </section>
      <Federations sports={sports} />
    </main>
  );
}

/**
 * Photos of each sport, freely licensed on Wikimedia Commons, taken in Sweden or of Swedish athletes where one was found.
 * The credit under the photo is required by the CC BY and CC BY-SA licences. A sport without a photo shows its pictogram.
 */
const PHOTOS: Record<string, { file: string; src: string; by: string; licence: string; licenceUrl: string; place: string; focus?: string }> = {
  PB: { file: "Carambolage-EM 2015-Tag 3-Dreiband Finale-04.jpg", src: "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0d/Carambolage-EM_2015-Tag_3-Dreiband_Finale-04.jpg/1280px-Carambolage-EM_2015-Tag_3-Dreiband_Finale-04.jpg", by: "LezFraniak", licence: "CC BY-SA 3.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/", place: "Three-cushion European Championship final 2015: Torbjörn Blomdahl (SWE) against Eddy Merckx (BEL)", focus: "45% 50%" },
  AR: { file: "Swedish Open 3D 2013.jpg", src: "https://upload.wikimedia.org/wikipedia/commons/5/59/Swedish_Open_3D_2013.jpg", by: "Jukka Hast", licence: "CC BY 2.0", licenceUrl: "https://creativecommons.org/licenses/by/2.0/", place: "Swedish Open 3D archery 2013", focus: "50% 40%" },
  BO: { file: "Boule games in the boulodrome at Brastad arena 8.jpg", src: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/83/Boule_games_in_the_boulodrome_at_Brastad_arena_8.jpg/1280px-Boule_games_in_the_boulodrome_at_Brastad_arena_8.jpg", by: "W.carter", licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/", place: "Boulodrome at Brastad arena, Lysekil" },
  MG: { file: "Minigolf vid Bosarpasjön.jpg", src: "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e7/Minigolf_vid_Bosarpasj%C3%B6n.jpg/1280px-Minigolf_vid_Bosarpasj%C3%B6n.jpg", by: "David Castor", licence: "CC0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/", place: "Sjövikens IF minigolf course at Bosarpasjön" },
  CA: { file: "Gideälven Fliegenfischer-20140713-RM-133255.jpg", src: "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/64/Gide%C3%A4lven_Fliegenfischer-20140713-RM-133255.jpg/1280px-Gide%C3%A4lven_Fliegenfischer-20140713-RM-133255.jpg", by: "Ermell", licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/", place: "Fly casting on Gideälven" },
  FD: { file: "HT 20120506 Last Import-58.jpg", src: "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2a/HT_20120506_Last_Import-58.jpg/1280px-HT_20120506_Last_Import-58.jpg", by: "Mattias Handley", licence: "CC BY 2.0", licenceUrl: "https://creativecommons.org/licenses/by/2.0/", place: "Disc golfer teeing off in Sweden" },
  SH: { file: "KHF2.jpg", src: "https://upload.wikimedia.org/wikipedia/commons/d/d7/KHF2.jpg", by: "LGH", licence: "CC BY-SA 3.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/", place: "Short-range field shooting, Trosa-Vagnhärads Skyttegille" },
};
const commons = (file: string) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, "_"))}`;

/*
 * Prefetch: the photos start downloading as soon as this module loads, while the requirement data is still on its way,
 * so the first slide is ready when the cover appears and later slides change without a blank frame.
 * The first photo goes at high priority, the rest at low priority so they don't compete with the app's own requests.
 * The Image objects are kept so the decoded photos stay in memory.
 */
const prefetched: HTMLImageElement[] = [];
function prefetchPhotos() {
  if (typeof window === "undefined" || prefetched.length) return;
  Object.values(PHOTOS).forEach((p, k) => {
    const img = new Image();
    img.decoding = "async";
    (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = k === 0 ? "high" : "low";
    img.src = p.src;
    prefetched.push(img);
  });
}
prefetchPhotos();

/** One sport at a time, moving on by itself; it stops while the pointer or keyboard focus is on it. */
function SportSlides({ sports }: { sports: string[] }) {
  const { data } = useData();
  const [i, setI] = useState(0);
  const [held, setHeld] = useState(false);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const [still] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const n = sports.length;
  const go = (k: number) => setI(((k % n) + n) % n);
  const playing = !held && !still && n > 1;

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setI((x) => (x + 1) % n), SLIDE_MS);
    return () => clearTimeout(t);
  }, [i, playing, n]);

  if (!n) return null;
  const code = sports[i]!;
  const sport = data.sports[code]!;
  const photo = broken[code] ? undefined : PHOTOS[code];

  return (
    <section className="slides" aria-roledescription="carousel" aria-label="The seven sports"
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setHeld(false); }}>
      <figure className="slide" key={code} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${n}: ${sport.name}`} aria-live={playing ? "off" : "polite"}>
        <div className="slide-frame">
          {photo
            ? <img src={photo.src} decoding="async" alt={`${sport.name}: ${photo.place}`} style={photo.focus ? { objectPosition: photo.focus } : undefined}
                onError={() => setBroken((b) => ({ ...b, [code]: true }))} />
            : <span className="slide-icon" aria-hidden="true" style={icon(code)} />}
          <span className="slide-label">{sport.name}</span>
          {photo && (
            // The licences need the credit; it stays one hover or tab away instead of a line under the photo.
            <figcaption className="slide-credit">
              <span className="slide-info" aria-hidden="true">i</span>
              <span className="slide-credit-text">
                {photo.place}. Photo: <a href={commons(photo.file)} target="_blank" rel="noreferrer">{photo.by}</a>,{" "}
                <a href={photo.licenceUrl} target="_blank" rel="noreferrer">{photo.licence}</a>, via Wikimedia Commons
              </span>
            </figcaption>
          )}
        </div>
      </figure>

      <div className="slide-bar" aria-hidden="true">
        <span key={`${i}-${playing}`} className={playing ? "run" : ""} style={{ animationDuration: `${SLIDE_MS}ms` }} />
      </div>

      <div className="slide-nav">
        <button type="button" className="slide-arrow" onClick={() => go(i - 1)} aria-label="Previous sport">←</button>
        <div className="slide-picks" role="group" aria-label="Choose a sport">
          {sports.map((c, k) => (
            <button key={c} type="button" aria-pressed={k === i} aria-label={data.sports[c]!.name} title={data.sports[c]!.name} onClick={() => go(k)}>
              <span aria-hidden="true" style={icon(c)} />
            </button>
          ))}
        </div>
        <button type="button" className="slide-arrow" onClick={() => go(i + 1)} aria-label="Next sport">→</button>
      </div>
    </section>
  );
}

/** Each federation's website. Logo files go in web/public/federations/<code>.svg or .png (see the README there). */
const FEDERATION_SITES: Record<string, string> = {
  PB: "https://www.biljardforbundet.se", AR: "https://www.bagskytte.se", BO: "https://www.svenskboule.se", MG: "https://www.bangolf.se",
  CA: "https://www.castingsport.se", FD: "https://www.frisbeesport.se", SH: "https://www.skyttesport.se",
};

/** The seven federations behind Center P, as a row of logos; a federation without a logo file shows its name. */
function Federations({ sports }: { sports: string[] }) {
  const { data } = useData();
  return (
    <section className="feds" aria-labelledby="feds-title">
      <h2 id="feds-title">The federations behind Center P</h2>
      <ul>
        {sports.map((c) => {
          const name = data.sports[c]!.federation.name;
          const site = FEDERATION_SITES[c];
          const body = <FederationLogo code={c} name={name} />;
          return <li key={c}>{site ? <a href={site} target="_blank" rel="noreferrer" title={name}>{body}</a> : body}</li>;
        })}
      </ul>
    </section>
  );
}

/** Each federation's own logo, as published on its website. A file in web/public/federations/ takes precedence. */
const FEDERATION_LOGOS: Record<string, string> = {
  PB: "https://www.biljardforbundet.se/images/18.23228d3b181800161624451/1655905453272/SvenskaBiljardforbundet.png",
  BO: "https://www.svenskboule.se/images/18.5d1cfb1c18125dbfb0bf669/1655473810745/SV_Bouleforbundet_logo.png",
  MG: "https://www.bangolf.se/images/18.29e464f7199c9115d9fb2340/1793045131339/Svensk-Bangolf-logo-blue.webp",
  CA: "https://www.castingsport.se/wp-content/uploads/2025/01/cropped-Logga-Cforbundet-1-1.jpeg",
  FD: "https://frisbeesport.se/wp-content/uploads/2022/12/LOGOTYP-SVENSK-FRISBEESPORT-SVART-500.png",
  SH: "https://www.skyttesport.se/media/fx0jm1cf/svenska_skyttesportforbundet.svg",
};

function FederationLogo({ code, name }: { code: string; name: string }) {
  const sources = [`/federations/${code}.png`, `/federations/${code}.svg`, FEDERATION_LOGOS[code]].filter((x): x is string => !!x);
  const [k, setK] = useState(0);
  if (k < sources.length) return <img className="fed-logo" src={sources[k]} alt={name} onError={() => setK(k + 1)} />;
  return <span className="fed-name"><span className="fed-icon" aria-hidden="true" style={icon(code)} />{name}</span>;
}
