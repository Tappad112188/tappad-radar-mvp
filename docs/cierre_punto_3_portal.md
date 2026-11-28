# Cierre funcional del punto 3 — Portal de clientes

Fecha: 2026-11-28.

- Registro, confirmación real por Gmail, recuperación y cambio de contraseña e inicio de sesión: aprobados mediante pruebas supervisadas.
- Redirección de confirmación versión 14: usuario confirmó llegada al formulario sin 404.
- Autorización HTTP: administrador 403 admin_cannot_purchase; cuenta sin vínculo 403 buyer_link_required; cliente 37 sin permiso piloto; cancelación ajena 404 subscription_not_found.
- RLS y navegador: pruebas previas aprobadas; ejecución navegador 46184314614, HTML 46184314632, Pages 46184314556 exitosas. Prueba de navegador con mocks, no pago real.
- Correcciones: 45277af05952c79d5a303efaf7515c8be5c96c88, 580fdfa1857787e252615c2ba135b7e58d3295da, 3b9f108f3e06fd1a52cceaafb390290d140c9178.
- Limpieza verificada en Supabase: identidad temporal 0, cliente 37 0; suscripción piloto 5 del cliente 4 pendiente, pagos 0.

Cierre funcional del alcance de pruebas del punto 3. No equivale a lanzamiento comercial: contratación pública cerrada, pago y cancelación real pendientes de prueba integral, publicación del portal comercial definitivo y auditoría final pendientes en sus puntos correspondientes. Sin fusión a main ni cobros.
