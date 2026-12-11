# =============================================================================
# urls.py  ->  Mapa de direcciones de la página. Conecta cada ruta del
# navegador (/api/estado, /api/nomina, /style.css...) con su vista en views.py.
# =============================================================================

from django.urls import re_path

from . import views

# Misma estructura de rutas que tenía la app original:
#   /api/...  -> la API (JSON) que entiende static/app.js
#   cualquier otra ruta -> archivos de la interfaz (static/)
urlpatterns = [
    # API GET: estado, buscador de participantes y texto de WhatsApp
    re_path(r"^api/(estado|participantes|texto)$", views.api_get),
    # API login/logout de la directiva
    re_path(r"^api/(login|logout)$", views.api_auth),
    # API de colecciones (crear nómina, jugadores, multas, donaciones, partidos, motivos, reglas, reglamento, canchas, config)
    re_path(r"^api/(nomina|jugadores|multas|donaciones|permisos|partidos|motivos|reglas|reglamento|canchas|config)$", views.api_post),
    # Borrado en bloque del historial de partidos (todo o por año)
    re_path(r"^api/partidos/historial$", views.api_historial),
    # Borrado de las multas pagadas dentro de un rango de meses (corte)
    re_path(r"^api/multas/limpiar$", views.api_multas_limpiar),
    # Copia de seguridad de la base de datos
    re_path(r"^api/config/backup$", views.api_backup),
    # Importar una copia de seguridad (archivo .db subido desde la interfaz)
    re_path(r"^api/config/importar$", views.api_importar),
    # API sobre un elemento concreto: /api/nomina/3, /api/multas/2/pagar...
    re_path(r"^api/(nomina|multas|donaciones|jugadores|partidos|motivos|canchas|permisos|reglas|reglamento)/(\d+)(?:/(\w+))?$",
            views.api_item),
    # Interfaz: cualquier otra ruta sirve un archivo estático (index.html, css, js)
    re_path(r"^(?P<ruta>.*)$", views.archivo),
]