# Marmotour — sitio web

Sitio estático de [marmotour.mx](https://www.marmotour.mx), generado con `build.py` y publicado en cPanel con GitHub Actions.

## Cómo está organizado

- `data/` — el contenido. `site.yml` (datos generales), `pages.yml` (qué páginas existen) y una carpeta por idioma con un archivo por página.
- `templates/` — las plantillas HTML (Jinja2).
- `static/` — CSS, JavaScript e imágenes (`.webp` en dos anchos: `-800` y `-1600`).
- `public/` — el resultado del build. No se sube al repo.

## Ramas y publicación

- `staging` → se publica en `https://nueva.marmotour.mx/staging/` para revisión (sin indexar, sin analítica).
- `main` → producción. Solo se actualiza cuando Andrés dice "publish".

## Probar en local

```bash
pip install -r requirements.txt
python3 build.py --staging
cd public && python3 -m http.server 8000
```

## Lanzamiento

En `data/site.yml`, cambiar `launched: false` a `true` para permitir la indexación en Google.
