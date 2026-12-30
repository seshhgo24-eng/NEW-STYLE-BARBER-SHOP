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

- Las citas públicas se muestran en horas exactas de una hora completa, desde las
  6:00 AM hasta las 9:00 PM como última hora de inicio, con cierre a las 10:00 PM.
  El servidor valida el rango y obliga a iniciar en punto (`:00`).
- El cliente puede seleccionar varios servicios para una sola cita. La reserva
  ocupa una sola hora completa y el total mostrado suma todos los servicios.
- Los horarios se consultan en Supabase y se actualizan cada 30 segundos.
- Al apartar un horario, el cliente dispone de hasta 30 minutos para finalizar
  la cita. Un apartado vencido se libera al consultar o intentar reservar.
- Pago móvil requiere referencia y queda en estado `pending` hasta que Ender
  compruebe el pago. La aplicación no verifica pagos bancarios.
- Efectivo requiere aceptar el compromiso de pagar en el local y se registra
  en estado `confirmed`.
- El número de referencia y los datos del cliente no son visibles mediante la
  consulta pública de disponibilidad.

## Panel privado

- El acceso está en `admin.html`.
- Los usuarios inician sesión con cédula y contraseña. La cédula se convierte en
  una cuenta interna con correo `c<cédula>@newstyle.local`; no se almacena en la
  URL ni se envía como dirección visible a terceros.
- Cada cuenta debe existir en Supabase Auth y tener un registro activo en
  `public.staff_profiles`.
- La primera contraseña puede ser temporal y el usuario debe cambiarla al entrar.
- `admin` puede gestionar servicios y precios. `ender` puede revisar citas,
  pagos, cancelaciones y bloqueos, pero no editar servicios.
- Ender puede crear citas manuales para clientes que llegan sin reserva. La cita
  manual queda confirmada y ocupa el rango completo del servicio seleccionado.
- Los bloqueos de horario ocupan desde la hora inicial hasta la hora final
  elegida y impiden nuevas reservas dentro de ese rango.

## Activación por cédula

Las cédulas autorizadas están configuradas en el proyecto Supabase como invitaciones
privadas. Desde `/admin.html`, la primera vez que una persona autorizada ingresa:

1. Escribe su cédula solo con números.
2. Escribe la contraseña que desea crear.
3. El sistema crea su cuenta privada y asigna su rol autorizado.

La contraseña no se almacena en el repositorio ni se muestra al chat. Si
Supabase tiene la confirmación de correo activada para registros nuevos, debe
desactivarse en **Authentication → Settings → Email Auth** porque las cuentas
usan una dirección interna y no un correo externo.

### Configuración manual de cuentas

1. En Supabase Auth, crea la cuenta con el correo interno
   `c<cédula>@newstyle.local` y una contraseña temporal.
2. Copia el UUID de la cuenta creada.
3. Inserta el perfil en `public.staff_profiles` con:

```sql
insert into public.staff_profiles
  (id, cedula, display_name, role, active, password_changed)
values
  ('UUID-DE-AUTH', 'NUMEROS-SIN-CEDULA', 'Nombre', 'ender', true, false);
```

Usa `admin` solo para el propietario. No compartas contraseñas ni UUID en el
chat ni los envíes al repositorio.

## Avisos

El panel puede solicitar permisos de notificaciones y renovar la agenda cada
30 segundos. Esto muestra avisos mientras el panel está abierto o instalado.
Los avisos push cerrados requieren una suscripción Web Push y una clave privada
VAPID configurada en una Edge Function, y deben desplegarse después de publicar
la app con HTTPS.

## Revisión manual

Usa el panel privado para confirmar o cancelar citas. La comprobación bancaria
del Pago móvil sigue siendo manual: el panel no verifica transferencias.
