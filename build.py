#!/usr/bin/env python3
"""Genera el sitio estático de Marmotour en public/.

Uso:
  python3 build.py                 # producción (raíz del dominio)
  python3 build.py --staging       # vista previa en /staging/ (noindex, sin analítica)

El contenido vive en data/ (YAML), las plantillas en templates/ y los archivos
fijos (CSS, JS, imágenes) en static/. Nada de esto requiere servidor: el
resultado son páginas HTML listas para subir a public_html.
"""
import argparse
import json
import os
import shutil
from datetime import date
from pathlib import Path

import yaml
from jinja2 import Environment, FileSystemLoader, StrictUndefined

ROOT = Path(__file__).parent
DATA = ROOT / "data"
OUT = ROOT / "public"


def load_yaml(path):
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def image_sizes():
    """Mapa nombre -> anchos disponibles, leído de static/images/*-<ancho>.webp."""
    sizes = {}
    for p in (ROOT / "static" / "images").glob("*.webp"):
        stem, _, width = p.stem.rpartition("-")
        if width.isdigit():
            sizes.setdefault(stem, []).append(int(width))
    return {k: sorted(v) for k, v in sizes.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--staging", action="store_true")
    args = ap.parse_args()

    site = load_yaml(DATA / "site.yml")
    env_name = "staging" if args.staging else "production"
    base = "/staging/" if args.staging else "/"
    # Hasta el lanzamiento, ningún entorno se indexa.
    indexable = bool(site.get("launched")) and not args.staging

    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "static", OUT)

    sizes = image_sizes()
    env = Environment(
        loader=FileSystemLoader(ROOT / "templates"),
        undefined=StrictUndefined,
        autoescape=True,
        trim_blocks=True,
        lstrip_blocks=True,
    )

    def url(path=""):
        return base + path.lstrip("/")

    def img_srcset(name):
        ws = sizes.get(name)
        if not ws:
            raise ValueError(f"Imagen no encontrada en static/images: {name}")
        return ", ".join(f"{url(f'images/{name}-{w}.webp')} {w}w" for w in ws)

    def img_src(name):
        ws = sizes.get(name)
        if not ws:
            raise ValueError(f"Imagen no encontrada en static/images: {name}")
        return url(f"images/{name}-{ws[0]}.webp")

    env.globals.update(
        site=site,
        env_name=env_name,
        indexable=indexable,
        url=url,
        img_srcset=img_srcset,
        img_src=img_src,
        build_date=date.today().isoformat(),
    )
    env.filters["tojson_attr"] = lambda v: json.dumps(v, ensure_ascii=False)

    pages = load_yaml(DATA / "pages.yml")["pages"]
    for lang in site["languages"]:
        strings = load_yaml(DATA / lang / "common.yml")
        for page in pages:
            src = DATA / lang / f"{page['id']}.yml"
            if not src.exists():
                continue
            content = load_yaml(src)
            prefix = "" if lang == site["languages"][0] else f"{lang}/"
            out_path = prefix + page["path"]
            html = env.get_template(page["template"]).render(
                lang=lang,
                page=page,
                t=strings,
                c=content,
                canonical=site["domain"] + out_path,
                current=page["id"],
            )
            dest = OUT / out_path / "index.html"
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(html, encoding="utf-8")
            print("  ✓", "/" + out_path)

    robots = "User-agent: *\n"
    if indexable:
        robots += f"Allow: /\nDisallow: /staging/\n\nSitemap: {site['domain']}sitemap.xml\n"
    else:
        robots += "Disallow: /\n"
    (OUT / "robots.txt").write_text(robots, encoding="utf-8")
    print(f"Listo: {env_name}, base {base}, indexable={indexable}")


if __name__ == "__main__":
    main()
