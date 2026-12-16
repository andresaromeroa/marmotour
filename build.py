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

import markdown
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


def page_path_for(pages, page_id, lang):
    for p in pages:
        if p["id"] == page_id:
            return p.get("paths", {}).get(lang, p["path"])
    raise KeyError(page_id)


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

    def img_largest(name):
        ws = sizes.get(name)
        if not ws:
            raise ValueError(f"Imagen no encontrada en static/images: {name}")
        return site["domain"] + f"images/{name}-{ws[-1]}.webp"

    env.globals.update(
        img_largest=img_largest,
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
    langs = site["languages"]
    main_lang = langs[0]

    def prefix(lang):
        return "" if lang == main_lang else f"{lang}/"

    def load_routes(lang):
        return sorted(
            (dict(load_yaml(f), slug=f.stem) for f in (DATA / lang / "rutas").glob("*.yml")),
            key=lambda r: r.get("orden", 999),
        )

    # 1) Plan: qué página existe en qué idioma y en qué URL. Sirve para enlazar
    #    entre páginas por id, para hreflang y para el selector de idioma.
    plan = []          # (lang, key, template, out_path, page_id, data)
    paths = {}         # paths[lang][key] = out_path
    for lang in langs:
        paths[lang] = {}
        for page in pages:
            src = DATA / lang / f"{page['id']}.yml"
            if not src.exists():
                continue
            out_path = prefix(lang) + page.get("paths", {}).get(lang, page["path"])
            paths[lang][page["id"]] = out_path
            plan.append((lang, page["id"], page["template"], out_path, page["id"], src))
        route_base = page_path_for(pages, "rutas-populares", lang)
        for r in load_routes(lang):
            if r.get("page"):
                key = "ruta:" + r["slug"]
                out_path = f"{prefix(lang)}{route_base}{r['slug']}/"
                paths[lang][key] = out_path
                plan.append((lang, key, "ruta.html", out_path, "ruta", r))

    def alternates_for(key):
        return {l: paths[l][key] for l in langs if key in paths[l]}

    # 2) Render.
    built = []
    for lang in langs:
        strings = load_yaml(DATA / lang / "common.yml")
        routes = load_routes(lang)
        route_common = load_yaml(DATA / lang / "ruta.yml") if (DATA / lang / "ruta.yml").exists() else {}

        def link(key, _lang=lang):
            """URL de una página por id en el idioma actual; si no existe, la del idioma principal."""
            return url(paths[_lang].get(key) or paths[main_lang][key])

        for (plang, key, template, out_path, page_id, data) in plan:
            if plang != lang:
                continue
            extra = {}
            if template == "ruta.html":
                r = data
                content = dict(route_common, meta=dict(r["meta"], og_image=r["imagen"] or "hiace-calakmul"))
                extra["r"] = r
            else:
                content = load_yaml(data)
                if content.get("body_md"):
                    md_file = DATA / lang / content["body_md"]
                    extra["body_html"] = markdown.markdown(md_file.read_text(encoding="utf-8"), extensions=["toc", "attr_list"]) if md_file.exists() else ""
            ctx = dict(lang=lang, t=strings, c=content, canonical=site["domain"] + out_path,
                       current=page_id, page_path=out_path, routes=routes, link=link,
                       alternates=alternates_for(key), main_lang=main_lang)
            ctx.update(extra)
            html = env.get_template(template).render(**ctx)
            dest = OUT / out_path / "index.html"
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(html, encoding="utf-8")
            built.append("/" + out_path)

    for path in built:
        print("  ✓", path)

    sitemap = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for path in built:
        if path.endswith("/404/"):
            continue
        sitemap.append(f"  <url><loc>{site['domain']}{path.lstrip('/')}</loc><lastmod>{date.today().isoformat()}</lastmod></url>")
    sitemap.append("</urlset>")
    (OUT / "sitemap.xml").write_text("\n".join(sitemap) + "\n", encoding="utf-8")

    robots = "User-agent: *\n"
    if indexable:
        robots += f"Allow: /\nDisallow: /staging/\nDisallow: /panel/\n\nSitemap: {site['domain']}sitemap.xml\n"
    else:
        robots += "Disallow: /\n"
    (OUT / "robots.txt").write_text(robots, encoding="utf-8")
    print(f"Listo: {env_name}, base {base}, indexable={indexable}")


if __name__ == "__main__":
    main()
