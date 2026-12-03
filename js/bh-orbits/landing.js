/* Landing page: every black hole's orbit animated together in X-Y with an X-Z panel above it. */
(function () {
  "use strict";
  const BHO = window.BHO;
  const SUN = BHO.CAT.meta.sun_xyz;
  const R_SUN = Math.hypot(SUN[0], SUN[1]);
  const TRAIL_SEGMENTS = 14;
  const HOLD_MS = 3000;  // pause on the present day before looping back to the start
  const LABEL_MAX = 8;   // name labels next to the markers only while the sample is small
  const MAX_ZOOM = 50;

  const shortName = (o) => o.name.replace(/^Gaia\s+/i, "");
  /** Candidates are the black holes not flagged as high-confidence ("solid") detections. */
  const isCand = (o) => !!o.confidence && o.confidence !== "solid";
  BHO.isCandidate = isCand;

  class AllOrbits {
    /** @param {HTMLElement} el host element; @param {object[]} bhs catalogue entries */
    constructor(el, bhs) {
      this.el = el;
      this.bhs = bhs;
      this.speed = 200;     // Myr per second of animation
      this.trailMyr = 250;
      this.playing = false;
      this.userPaused = false;
      this.hover = null;
      this.holdUntil = 0;
      this.transform = d3.zoomIdentity;
      this.showCand = false;  // the landing view opens on the high-confidence black holes only
      this.onChange = null;   // called with the number shown whenever the candidates are toggled
      const nCand = bhs.filter(isCand).length;

      el.classList.add("ao");
      el.innerHTML = `
        <div class="ao-stage">
          <svg class="ao-bg" aria-hidden="true"></svg>
          <canvas class="ao-full" aria-hidden="true"></canvas>
          <canvas class="ao-trails" aria-hidden="true"></canvas>
          <svg class="ao-fg" role="img" aria-label="Animated orbits of the black holes in the X–Y and X–Z planes"></svg>
          <div class="ov-loading">Loading orbits…</div>
          <button type="button" class="btn btn-sm btn-outline-main ao-reset" hidden>Reset zoom</button>
        </div>
        <div class="ov-legend">
          <span><svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true"><path class="ao-swatch" d="M2,10Q10,2 19,7"/><circle class="ao-head" cx="19" cy="7" r="4"/></svg><i class="ao-leg-text">Black hole and its last <i class="ao-trail-len">250 Myr</i></i></span>
          <span class="ao-leg-cand" hidden><svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true"><path class="ao-swatch cand" d="M2,10Q10,2 19,7"/><circle class="ao-head cand" cx="19" cy="7" r="4"/></svg>Candidate</span>
          <span><svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">${BHO.SUN_GLYPH}</svg>Sun</span>
          <span><svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">${BHO.GC_GLYPH}</svg>Galactic centre</span>
          <span><svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true"><line class="ctx-solar-circle" x1="1" x2="21" y1="7" y2="7"/></svg>Solar circle</span>
        </div>
        <div class="ov-controls">
          <button type="button" class="btn btn-primary ov-play" aria-label="Play">${BHO.ICON_PLAY}</button>
          <input type="range" class="ov-time" min="-1000" max="0" step="0.5" value="0" aria-label="Time (Myr)">
          <output class="ov-tlabel">Present day</output>
          <label class="ov-opt">Speed
            <select class="ov-speed">
              <option value="50">50 Myr/s</option><option value="100">100 Myr/s</option>
              <option value="200" selected>200 Myr/s</option><option value="400">400 Myr/s</option>
              <option value="1000">1 Gyr/s</option>
            </select>
          </label>
          <label class="ov-opt">Trail
            <select class="ov-trail">
              <option value="100">100 Myr</option><option value="250" selected>250 Myr</option>
              <option value="500">500 Myr</option><option value="1000">1 Gyr</option>
            </select>
          </label>
          ${nCand ? `<label class="ov-opt ao-cand-opt"><input type="checkbox" class="form-check-input ao-cand-toggle">Show ${nCand} candidates</label>` : ""}
        </div>`;

      this.stage = el.querySelector(".ao-stage");
      this.svgBg = d3.select(el.querySelector(".ao-bg"));
      this.svgFg = d3.select(el.querySelector(".ao-fg"));
      this.cFull = el.querySelector(".ao-full");
      this.cTrail = el.querySelector(".ao-trails");
      this.loadingEl = el.querySelector(".ov-loading");
      this.resetBtn = el.querySelector(".ao-reset");
      this.slider = el.querySelector(".ov-time");
      this.tLabel = el.querySelector(".ov-tlabel");
      this.playBtn = el.querySelector(".ov-play");

      this.playBtn.addEventListener("click", () => {
        this.userPaused = this.playing;
        this.playing ? this.pause() : this.play();
      });
      this.slider.addEventListener("input", () => {
        this.userPaused = true;
        this.pause();
        this.holdUntil = 0;
        this.setTime(+this.slider.value);
      });
      el.querySelector(".ov-speed").addEventListener("change", (e) => { this.speed = +e.target.value; });
      el.querySelector(".ov-trail").addEventListener("change", (e) => {
        this.trailMyr = +e.target.value;
        el.querySelector(".ao-trail-len").textContent = e.target.selectedOptions[0].textContent;
        this.drawFrame();
      });

      el.querySelector(".ao-cand-toggle")?.addEventListener("change", (e) => this.setShowCand(e.target.checked));

      // hovering a black hole pauses the clock, highlights its orbit and shows its details
      const fg = el.querySelector(".ao-fg");
      fg.addEventListener("pointerover", (e) => {
        const g = e.target.closest(".ao-bh");
        if (g && !this.panning) this.setHover(this.items.find((d) => d.obj.id === g.dataset.id), e);
      });
      fg.addEventListener("pointermove", (e) => { if (this.hover) BHO.tooltip.move(e); });
      fg.addEventListener("pointerout", (e) => {
        const g = e.target.closest(".ao-bh");
        if (g && !e.relatedTarget?.closest?.(`.ao-bh[data-id="${g.dataset.id}"]`)) this.setHover(null);
      });
      fg.addEventListener("click", (e) => {
        const g = e.target.closest(".ao-bh");
        if (g) { BHO.tooltip.hide(); location.hash = `#/gallery/${encodeURIComponent(g.dataset.id)}`; }
      });

      // zoom and pan in the X-Y plane (X-Z follows, keeping equal aspect and the midplane centred).
      // As in the explorer: drag to pan, ctrl/cmd + wheel or pinch to zoom, double-click to reset.
      // Single-finger touches are left alone so the page can still be scrolled on a phone.
      this.zoom = d3.zoom()
        .scaleExtent([1, MAX_ZOOM])
        .filter((ev) => {
          if (ev.type === "wheel") return ev.ctrlKey || ev.metaKey;
          if (ev.type.startsWith("touch")) return ev.touches.length > 1;
          return !ev.button;
        })
        .on("start", (ev) => {
          if (ev.sourceEvent?.type === "mousedown") { this.panning = true; this.setHover(null); }
        })
        .on("zoom", (ev) => { this.transform = ev.transform; this.render(); })
        .on("end", () => { this.panning = false; });
      this.svgFg.call(this.zoom).on("dblclick.zoom", null).on("dblclick", () => this.resetZoom());
      this.resetBtn.addEventListener("click", () => this.resetZoom());

      this.tick = this.tick.bind(this);
      new ResizeObserver(() => this.layout()).observe(el);
      window.addEventListener("resize", () => this.layout());
      // canvas colours come from CSS custom properties, so re-read them when the theme flips
      new MutationObserver(() => { this.readColours(); this.drawFull(); this.drawFrame(); })
        .observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }

    // ------------------------------------------------------------- lifecycle
    /** Called when the landing view is shown: load the orbits once, then play (unless paused by the user). */
    async start() {
      this.visible = true;
      if (!this.loading) this.loading = this.load();
      await this.loading;
      if (!this.visible || !this.items.length) return;
      this.layout();
      if (!this.userPaused && !BHO.prefersReducedMotion()) this.play();
    }

    /** Called when the landing view is hidden. */
    stop() {
      this.visible = false;
      this.setHover(null);
      this.pause();
    }

    async load() {
      const orbits = await Promise.all(this.bhs.map((o) => BHO.loadOrbit(o.id).catch(() => null)));
      // candidates first, so the high-confidence orbits and markers are drawn on top of them
      this.items = this.bhs.map((obj, i) => ({ obj, orbit: orbits[i], cand: isCand(obj) })).filter((d) => d.orbit)
        .sort((a, b) => b.cand - a.cand);
      this.loadingEl.hidden = true;
      if (!this.items.length) {
        this.loadingEl.textContent = "Sorry, the orbits could not be loaded.";
        this.loadingEl.hidden = false;
        return;
      }
      this.t0 = d3.min(this.items, (d) => d.orbit.t0);
      this.tEnd = d3.max(this.items, (d) => d.orbit.tEnd);
      this.slider.min = this.t0;
      this.slider.max = this.tEnd;
      this.slider.step = d3.min(this.items, (d) => d.orbit.dt);
      this.readColours();
      // with reduced motion, open on the present day; otherwise start from the beginning
      this.t = BHO.prefersReducedMotion() ? this.tEnd : this.t0;
    }

    readColours() {
      const cs = getComputedStyle(this.el);
      this.colour = cs.getPropertyValue("--orbit").trim();
      this.colourCand = cs.getPropertyValue("--orbit-cand").trim();
    }

    /** The items currently on show: the high-confidence black holes, plus the candidates if toggled on. */
    get shown() {
      return (this.items || []).filter((d) => this.showCand || !d.cand);
    }

    setShowCand(v) {
      this.showCand = v;
      this.setHover(null);
      this.el.querySelector(".ao-leg-cand").hidden = !v;
      this.lastW = null;  // force a new layout: the shared scale depends on which orbits are shown
      this.layout();
      this.onChange?.(this.showCand);
    }

    // ---------------------------------------------------------------- layout
    /** Sizes, unzoomed scales, canvases and the foreground markers (on resize only). */
    layout() {
      const shown = this.shown;
      if (!shown.length) return;
      const W = Math.floor(this.el.clientWidth), vh = window.innerHeight;
      if (!W || (W === this.lastW && vh === this.lastVh)) return;
      this.lastW = W;
      this.lastVh = vh;

      // one shared, equal-aspect scale for every orbit (always including the Sun)
      const xyMax = d3.max(shown, (d) => d.orbit.xyMax);
      const zMax = d3.max(shown, (d) => d.orbit.zAbsMax);
      const L = BHO.niceHalf(Math.max(xyMax * 1.06, R_SUN + 1.4));
      const Lz = Math.min(L, Math.max(zMax * 1.15, 0.12 * L));
      const k = Lz / L, m = { l: 52, r: 10, t: 6, b: 42 }, g = 10;
      // fit the figure, legend and controls under the page header in one window height, within reason
      const maxH = Math.max(360, Math.min(vh - 360, 900));
      const S = Math.floor(Math.max(160, Math.min(W - m.l - m.r, (maxH - m.t - m.b - g) / (1 + k))));
      const kS = k * S, topXZ = m.t, topXY = m.t + kS + g;
      const Wd = m.l + S + m.r, H = Math.ceil(topXY + S + m.b);
      this.geom = {
        L, Lz, m, S, kS, topXZ, topXY, Wd, H,
        xs0: d3.scaleLinear([-L, L], [m.l, m.l + S]),
        ys0: d3.scaleLinear([-L, L], [topXY + S, topXY]),
        zs0: d3.scaleLinear([-Lz, Lz], [topXZ + kS, topXZ]),
      };
      this.stage.style.width = `${Wd}px`;
      this.stage.style.height = `${H}px`;
      this.resetBtn.style.left = `${m.l + S - 8}px`;
      this.resetBtn.style.top = `${topXY + 8}px`;

      // ---- canvases (HiDPI)
      const dpr = window.devicePixelRatio || 1;
      for (const c of [this.cFull, this.cTrail]) {
        c.width = Math.round(Wd * dpr);
        c.height = Math.round(H * dpr);
        c.style.width = `${Wd}px`;
        c.style.height = `${H}px`;
        c.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      // ---- foreground: moving markers, labels and hit areas, clipped to each panel
      const fg = this.svgFg;
      fg.selectAll("*").remove();
      fg.attr("width", Wd).attr("height", H).attr("viewBox", `0 0 ${Wd} ${H}`);
      const defs = fg.append("defs");
      // a transparent backdrop so the whole figure can be dragged, not just the markers
      fg.append("rect").attr("class", "ao-backdrop").attr("width", Wd).attr("height", H);
      const labels = shown.length <= LABEL_MAX;
      const panelRects = [[topXZ, kS], [topXY, S]];
      const layers = panelRects.map(([y, h], j) => {
        defs.append("clipPath").attr("id", `aof-${j}`).append("rect").attr("x", m.l).attr("y", y).attr("width", S).attr("height", h);
        return fg.append("g").attr("clip-path", `url(#aof-${j})`);
      });
      for (const d of shown) {
        d.heads = []; d.hits = [];
        layers.forEach((layer) => {
          const gb = layer.append("g").attr("class", "ao-bh").classed("cand", d.cand).attr("data-id", d.obj.id);
          d.heads.push(gb.append("circle").attr("class", "ao-head").attr("r", 5));
          d.hits.push(gb.append("circle").attr("class", "ao-hit").attr("r", 12));
          if (layer === layers[1]) d.labelG = gb;
        });
        d.label = labels ? d.labelG.append("text").attr("class", "ao-label").attr("dy", "0.35em").text(shortName(d.obj)) : null;
        d.labelW = d.label ? d.label.node().getComputedTextLength() : 0;
      }

      // the zoom works in X-Y pixel space; a new layout starts unzoomed
      const ext = [[m.l, topXY], [m.l + S, topXY + S]];
      this.zoom.extent(ext).translateExtent(ext);
      this.svgFg.call(this.zoom.transform, d3.zoomIdentity);  // -> render()
    }

    resetZoom() {
      this.svgFg.transition().duration(BHO.prefersReducedMotion() ? 0 : 450).call(this.zoom.transform, d3.zoomIdentity);
    }

    /** Everything that depends on the current zoom: context, axes, pixel positions and the full orbits. */
    render() {
      const G = this.geom;
      if (!G) return;
      const t = this.transform, { m, S, kS, topXZ, topXY, Wd, H } = G;
      const xs = t.rescaleX(G.xs0), ys = t.rescaleY(G.ys0);
      const zs = d3.scaleLinear([-G.Lz / t.k, G.Lz / t.k], G.zs0.range());
      this.resetBtn.hidden = t.k === 1 && t.x === 0 && t.y === 0;

      // ---- background: disc, solar circle, Sun, Galactic centre, frames, axes
      const bg = this.svgBg;
      bg.selectAll("*").remove();
      bg.attr("width", Wd).attr("height", H).attr("viewBox", `0 0 ${Wd} ${H}`);
      const defs = bg.append("defs");
      const grad = defs.append("radialGradient").attr("id", "ao-disc");
      [[0, 0.9], [0.25, 0.55], [0.6, 0.18], [1, 0]].forEach(([off, op]) =>
        grad.append("stop").attr("offset", off).attr("style", `stop-color: var(--disc); stop-opacity: ${op}`));
      const panel = (key, y, h, tag) => {
        defs.append("clipPath").attr("id", `ao-${key}`).append("rect").attr("x", m.l).attr("y", y).attr("width", S).attr("height", h);
        const ctx = bg.append("g").attr("clip-path", `url(#ao-${key})`);
        bg.append("rect").attr("class", "frame").attr("x", m.l).attr("y", y).attr("width", S).attr("height", h);
        if (h > 24) bg.append("text").attr("class", "panel-tag").attr("x", m.l + 6).attr("y", y + 14).text(tag);
        return ctx;
      };
      const glyph = (g, markup, x, y) => g.append("g").attr("transform", `translate(${x},${y})`).html(markup);

      const xz = panel("xz", topXZ, kS, "X–Z");
      xz.append("rect").attr("class", "ctx-disc-band").attr("x", xs(-BHO.DISC_R)).attr("width", xs(BHO.DISC_R) - xs(-BHO.DISC_R))
        .attr("y", zs(BHO.DISC_H)).attr("height", Math.max(1, zs(-BHO.DISC_H) - zs(BHO.DISC_H)));
      xz.append("line").attr("class", "ctx-midplane").attr("opacity", 0.5)
        .attr("x1", m.l).attr("x2", m.l + S).attr("y1", zs(0)).attr("y2", zs(0));
      glyph(xz, BHO.GC_GLYPH, xs(0), zs(0));
      glyph(xz, BHO.SUN_GLYPH, xs(SUN[0]), zs(SUN[2]));

      const xy = panel("xy", topXY, S, "X–Y");
      xy.append("circle").attr("cx", xs(0)).attr("cy", ys(0)).attr("r", xs(BHO.DISC_R) - xs(0)).attr("fill", "url(#ao-disc)");
      xy.append("circle").attr("class", "ctx-solar-circle").attr("cx", xs(0)).attr("cy", ys(0)).attr("r", xs(R_SUN) - xs(0));
      glyph(xy, BHO.GC_GLYPH, xs(0), ys(0));
      glyph(xy, BHO.SUN_GLYPH, xs(SUN[0]), ys(SUN[1]));

      const nXY = Math.max(4, Math.round(S / 70));
      bg.append("g").attr("class", "axis").attr("transform", `translate(0,${topXY + S})`)
        .call(d3.axisBottom(xs).ticks(nXY).tickSizeOuter(0)).select(".domain").remove();
      bg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
        .call(d3.axisLeft(ys).ticks(nXY).tickSizeOuter(0)).select(".domain").remove();
      bg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
        .call(d3.axisLeft(zs).ticks(Math.max(2, Math.floor(kS / 32))).tickSizeOuter(0)).select(".domain").remove();
      const lab = (txt, x, y, rotate) => {
        const tx = bg.append("text").attr("class", "axis-label").attr("text-anchor", "middle")
          .attr("transform", `translate(${x},${y})${rotate ? " rotate(-90)" : ""}`);
        BHO.richText(tx, txt);
      };
      lab("X [kpc]", m.l + S / 2, H - 6);
      lab("Y [kpc]", 13, topXY + S / 2, true);
      lab(kS >= 70 ? "Z [kpc]" : "Z", 13, topXZ + kS / 2 + (kS >= 70 ? 0 : 4), kS >= 70);

      // ---- pixel positions, recomputed per zoom so each frame is just lineTo calls
      this.panels = [
        { key: "xz", rect: [m.l, topXZ, S, kS], X: xs, Y: zs, yKey: "z" },
        { key: "xy", rect: [m.l, topXY, S, S], X: xs, Y: ys, yKey: "y" },
      ];
      for (const d of this.shown) {
        const o = d.orbit;
        if (!d.px) { d.px = new Float32Array(o.n); d.py = new Float32Array(o.n); d.pz = new Float32Array(o.n); }
        for (let i = 0; i < o.n; i++) { d.px[i] = xs(o.x[i]); d.py[i] = ys(o.y[i]); d.pz[i] = zs(o.z[i]); }
      }
      this.drawFull();
      this.setTime(this.t);
    }

    // --------------------------------------------------------------- drawing
    /** Strokes one orbit's whole path (samples i0..i1) onto a 2D context. */
    strokePath(ctx, d, Y, i0, i1, head) {
      ctx.beginPath();
      ctx.moveTo(d.px[i0], Y[i0]);
      for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(d.px[i], Y[i]);
      if (head) ctx.lineTo(head[0], head[1]);
      ctx.stroke();
    }

    /** Faint full orbits, drawn once per zoom / theme change. */
    drawFull() {
      if (!this.panels) return;
      const ctx = this.cFull.getContext("2d");
      ctx.clearRect(0, 0, this.geom.Wd, this.geom.H);
      ctx.lineWidth = 0.75;
      ctx.globalAlpha = 0.18;
      const shown = this.shown;
      for (const p of this.panels) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(...p.rect);
        ctx.clip();
        for (const d of shown) {
          ctx.strokeStyle = d.cand ? this.colourCand : this.colour;
          this.strokePath(ctx, d, p.key === "xy" ? d.py : d.pz, 0, d.orbit.n - 1);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    drawFrame() {
      if (!this.panels) return;
      const ctx = this.cTrail.getContext("2d");
      ctx.clearRect(0, 0, this.geom.Wd, this.geom.H);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const placed = [];
      const xyRect = this.panels[1].rect;

      for (const d of this.shown) {
        ctx.strokeStyle = d.cand ? this.colourCand : this.colour;
        const o = d.orbit, before = this.t < o.t0 - o.dt / 2;
        const f = BHO.orbitIndex(o, this.t), i1 = Math.floor(f), pos = BHO.orbitAt(o, f);
        const i0 = Math.max(0, i1 - Math.round(this.trailMyr / o.dt));
        const dim = this.hover && this.hover !== d ? 0.2 : 1;

        this.panels.forEach((p, j) => {
          const Y = p.key === "xy" ? d.py : d.pz;
          const hx = p.X(pos.x), hy = p.Y(pos[p.yKey]);
          d.heads[j].attr("cx", hx).attr("cy", hy).attr("visibility", before ? "hidden" : null);
          d.hits[j].attr("cx", hx).attr("cy", hy).attr("visibility", before ? "hidden" : null);
          if (before) return;
          ctx.save();
          ctx.beginPath();
          ctx.rect(...p.rect);
          ctx.clip();
          if (this.hover === d) {
            // the highlighted black hole also gets its whole orbit
            ctx.globalAlpha = 0.45;
            ctx.lineWidth = 1;
            this.strokePath(ctx, d, Y, 0, o.n - 1);
          }
          for (let k = 0; k < TRAIL_SEGMENTS; k++) {
            const a = i0 + Math.floor((k * (i1 - i0)) / TRAIL_SEGMENTS);
            const b = i0 + Math.floor(((k + 1) * (i1 - i0)) / TRAIL_SEGMENTS);
            const last = k === TRAIL_SEGMENTS - 1;
            if (b <= a && !last) continue;
            const fk = (k + 1) / TRAIL_SEGMENTS;
            ctx.globalAlpha = (0.1 + 0.9 * fk ** 1.6) * dim;
            ctx.lineWidth = 0.9 + 1.6 * fk;
            this.strokePath(ctx, d, Y, a, b, last ? [hx, hy] : null);
          }
          ctx.restore();
        });

        // name label beside the X-Y marker: right if free, else left, else hidden
        if (d.label) {
          const hx = this.panels[1].X(pos.x), hy = this.panels[1].Y(pos.y), h = 14;
          const inside = hx >= xyRect[0] && hx <= xyRect[0] + xyRect[2] && hy >= xyRect[1] && hy <= xyRect[1] + xyRect[3];
          const right = [hx + 9, hy - h / 2, d.labelW, h], left = [hx - 9 - d.labelW, hy - h / 2, d.labelW, h];
          const free = (r) => !placed.some((q) => r[0] < q[0] + q[2] && q[0] < r[0] + r[2] && r[1] < q[1] + q[3] && q[1] < r[1] + r[3]);
          const box = before || !inside ? null : free(right) ? right : free(left) ? left : null;
          if (box) placed.push(box);
          d.label.attr("visibility", box ? null : "hidden").attr("x", box ? box[0] : 0).attr("y", hy);
        }
      }
      ctx.globalAlpha = 1;
    }

    // ------------------------------------------------------------- animation
    setTime(t) {
      if (this.t0 === undefined) return;
      this.t = Math.min(this.tEnd, Math.max(this.t0, t));
      this.slider.value = this.t;
      const ago = this.tEnd - this.t;
      this.tLabel.textContent = ago < 0.25 ? "Present day" : `${d3.format(",.0f")(ago)} Myr ago`;
      this.drawFrame();
    }

    setHover(d, ev) {
      d = d || null;
      if (d === this.hover) return;
      this.hover = d;
      this.el.classList.toggle("has-hover", !!d);
      this.svgFg.selectAll(".ao-bh").classed("hov", function () { return !!d && this.dataset.id === d.obj.id; });
      if (d) BHO.tooltip.show(BHO.tooltipHTML(d.obj).replace("Click to show its orbit", "Click to open in the gallery"), ev);
      else BHO.tooltip.hide();
      this.drawFrame();
    }

    play() {
      if (this.t0 === undefined) return;
      if (this.t >= this.tEnd - 0.25) this.setTime(this.t0);
      this.playing = true;
      this.holdUntil = 0;
      this.playBtn.innerHTML = BHO.ICON_PAUSE;
      this.playBtn.setAttribute("aria-label", "Pause");
      this.last = performance.now();
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(this.tick);
    }

    pause() {
      this.playing = false;
      cancelAnimationFrame(this.raf);
      this.playBtn.innerHTML = BHO.ICON_PLAY;
      this.playBtn.setAttribute("aria-label", "Play");
    }

    tick(now) {
      if (!this.playing) return;
      const dtSec = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (!this.hover) {  // the clock stops while a black hole is hovered
        if (this.holdUntil) {
          if (now >= this.holdUntil) { this.holdUntil = 0; this.setTime(this.t0); }
        } else {
          const t = this.t + this.speed * dtSec;
          if (t >= this.tEnd) { this.setTime(this.tEnd); this.holdUntil = now + HOLD_MS; }
          else this.setTime(t);
        }
      }
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  BHO.AllOrbits = AllOrbits;
})();
