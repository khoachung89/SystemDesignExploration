#!/usr/bin/env python3
"""Build a zoomable diagrams.html from the ```mermaid blocks of a README.

Usage:
    python3 tools/build_diagrams_html.py vol1/ch01-scale-from-zero-to-millions/README.md

Writes diagrams.html next to the README. Each diagram gets the nearest
heading above it as its title, and can be zoomed (mouse wheel, +/- buttons),
panned (drag) and opened full screen. Mermaid and svg-pan-zoom are loaded
from the jsDelivr CDN, so the page needs an internet connection.
"""

from __future__ import annotations

import html
import re
import sys
from pathlib import Path

TEMPLATE = """<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · sơ đồ</title>
<style>
  body {{ margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f4f6f8; color: #1f2933; }}
  header {{ padding: 20px 28px 4px; }}
  header h1 {{ margin: 0 0 4px; font-size: 1.4rem; }}
  header p {{ margin: 0; color: #6b7280; font-size: .9rem; }}
  nav {{ padding: 8px 28px; display: flex; flex-wrap: wrap; gap: 6px; }}
  nav a {{ font-size: .8rem; background: #fff; border: 1px solid #d1d5db; border-radius: 999px; padding: 3px 10px; color: #1f2933; text-decoration: none; }}
  main {{ padding: 8px 28px 40px; display: grid; gap: 20px; }}
  .card {{ background: #fff; border-radius: 10px; box-shadow: 0 1px 3px rgba(0,0,0,.08); overflow: hidden; }}
  .card h2 {{ font-size: 1rem; margin: 0; padding: 12px 16px; border-bottom: 1px solid #eef0f3; display: flex; justify-content: space-between; align-items: center; }}
  .tools button {{ border: 1px solid #d1d5db; background: #fff; border-radius: 6px; width: 30px; height: 28px; cursor: pointer; font-size: .95rem; margin-left: 4px; }}
  .tools button:hover {{ background: #eef2f7; }}
  .stage {{ height: 520px; cursor: grab; }}
  .stage:active {{ cursor: grabbing; }}
  .stage svg {{ width: 100%; height: 100%; max-width: none !important; }}
  .card:fullscreen {{ display: flex; flex-direction: column; border-radius: 0; }}
  .card:fullscreen .stage {{ flex: 1; height: auto; }}
  .src {{ display: none; }}
</style>
</head>
<body>
<header>
  <h1>{title}</h1>
  <p>Cuộn chuột để phóng to/thu nhỏ, kéo để di chuyển, ⛶ để xem toàn màn hình, ⟲ để về ban đầu. Sinh tự động từ README.md.</p>
</header>
<nav>{nav}</nav>
<main>
{cards}
</main>
<script src="https://cdn.jsdelivr.net/npm/svg-pan-zoom@3.6.2/dist/svg-pan-zoom.min.js"></script>
<script type="module">
  import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
  mermaid.initialize({{ startOnLoad: false, theme: "default", securityLevel: "strict" }});
  const cards = document.querySelectorAll(".card");
  for (const [i, card] of cards.entries()) {{
    const stage = card.querySelector(".stage");
    const code = card.querySelector(".src").textContent;
    try {{
      const {{ svg }} = await mermaid.render("d" + i, code);
      stage.innerHTML = svg;
      const el = stage.querySelector("svg");
      el.removeAttribute("style");
      const pz = svgPanZoom(el, {{ zoomEnabled: true, controlIconsEnabled: false, fit: true, center: true, minZoom: 0.2, maxZoom: 20, zoomScaleSensitivity: 0.3 }});
      const reset = () => {{ pz.resize(); pz.fit(); pz.center(); }};
      card.querySelector("[data-a=in]").onclick = () => pz.zoomIn();
      card.querySelector("[data-a=out]").onclick = () => pz.zoomOut();
      card.querySelector("[data-a=reset]").onclick = reset;
      card.querySelector("[data-a=full]").onclick = async () => {{
        if (document.fullscreenElement) await document.exitFullscreen();
        else await card.requestFullscreen();
      }};
      card.addEventListener("fullscreenchange", () => setTimeout(reset, 50));
      window.addEventListener("resize", () => pz.resize());
    }} catch (e) {{
      stage.textContent = "Không vẽ được sơ đồ: " + e.message;
    }}
  }}
</script>
</body>
</html>
"""

CARD = """<section class="card" id="{anchor}">
  <h2><span>{title}</span><span class="tools">
    <button data-a="in" title="Phóng to">+</button><button data-a="out" title="Thu nhỏ">−</button><button data-a="reset" title="Về ban đầu">⟲</button><button data-a="full" title="Toàn màn hình">⛶</button>
  </span></h2>
  <div class="stage"></div>
  <pre class="src">{code}</pre>
</section>"""


def extract(markdown: str) -> list[tuple[str, str]]:
    """Return (nearest heading, mermaid source) pairs in document order."""
    diagrams: list[tuple[str, str]] = []
    heading = "Sơ đồ"
    in_block, buf = False, []
    for line in markdown.splitlines():
        if not in_block:
            m = re.match(r"^(#{1,6})\s+(.*)", line)
            if m:
                heading = m.group(2).strip()
            if line.strip().startswith("```mermaid"):
                in_block, buf = True, []
            continue
        if line.strip() == "```":
            diagrams.append((heading, "\n".join(buf)))
            in_block = False
        else:
            buf.append(line)
    return diagrams


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    readme = Path(sys.argv[1])
    text = readme.read_text(encoding="utf-8")
    title_match = re.search(r"^#\s+(.*)", text, re.M)
    title = title_match.group(1).strip() if title_match else readme.parent.name
    diagrams = extract(text)
    cards, nav, used = [], [], {}
    for heading, code in diagrams:
        n = used.get(heading, 0) + 1
        used[heading] = n
        label = heading if n == 1 else f"{heading} ({n})"
        anchor = f"d{len(cards) + 1}"
        cards.append(CARD.format(anchor=anchor, title=html.escape(label), code=html.escape(code)))
        nav.append(f'<a href="#{anchor}">{html.escape(label)}</a>')
    out = readme.with_name("diagrams.html")
    out.write_text(TEMPLATE.format(title=html.escape(title), nav="".join(nav), cards="\n".join(cards)), encoding="utf-8")
    print(f"{out}: {len(diagrams)} diagrams")


if __name__ == "__main__":
    main()
