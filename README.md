# New Style Barber Shop

## Vista local

Desde esta carpeta, ejecuta `python -m http.server 5500` y abre
`http://127.0.0.1:5500/`. La agenda utiliza el proyecto de Supabase de la
barbería y necesita conexión a internet.

## Apariencia

La página usa el modo claro por defecto. El selector superior permite cambiar
al modo oscuro y recuerda la preferencia en el navegador. Las animaciones se
reducen cuando el dispositivo solicita movimiento reducido.

## Instalación en el teléfono

- En Android, abre la página en Chrome y utiliza «Instalar aplicación» desde la
  sección de instalación o el menú del navegador.
- En iPhone, abre la página en Safari y selecciona Compartir → «Añadir a
  pantalla de inicio».
- Para instalarla en un teléfono debe publicarse en una dirección HTTPS.
  `127.0.0.1` sirve para probar en el mismo equipo, no desde otro dispositivo.
- La aplicación necesita conexión: no almacena la agenda ni los datos de las
  reservas para usarlos sin internet.

Las notificaciones de nuevas citas a Ender aún no están implementadas.
Para enviarlas incluso con la aplicación cerrada hace falta publicar con HTTPS,
crear su acceso privado y configurar la entrega de notificaciones. En iPhone
también debe instalar la aplicación en la pantalla de inicio y autorizar los avisos.

## Reservas

- Los horarios se consultan en Supabase y se actualizan cada 30 segundos.
- Al apartar un horario, el cliente dispone de hasta 30 minutos para finalizar
  la cita. Un apartado vencido se libera al consultar o intentar reservar.
- Pago móvil requiere referencia y queda en estado `pending` hasta que Ender
  compruebe el pago. La aplicación no verifica pagos bancarios.
- Efectivo requiere aceptar el compromiso de pagar en el local y se registra
  en estado `confirmed`.
- El número de referencia y los datos del cliente no son visibles mediante la
  consulta pública de disponibilidad.

## Revisión manual

Hasta implementar el panel privado, una persona autorizada puede revisar
`booking_appointments` en el editor de tablas de Supabase. Tras comprobar el
pago, puede cambiar `status` de `pending` a `confirmed`; para anular una cita
puede cambiarlo a `cancelled`. Un cambio a `cancelled` libera el horario.
No se deben compartir claves secretas ni usar una clave de servicio en la página.

La aplicación todavía necesita un panel privado y protección contra reservas
abusivas antes de publicarse para clientes.
