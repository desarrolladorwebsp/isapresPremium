# Medición de leads de Isapres Premium

## Qué cuenta como conversión

El objetivo comercial es una solicitud guardada en el CRM. En **Equipo → Reportes → Analítica web** la tasa de conversión es el porcentaje de sesiones medidas con al menos un `Lead`. Una actualización de un cliente existente también cuenta. Para saber cuántos clientes nuevos se crearon, consulta el CRM.

En portada, el servidor comprueba el identificador devuelto por `registerLeadClient`. En el cotizador comprueba que la solicitud guardada tenga usuario asociado. Un correo enviado, un clic, un envío fallido o una respuesta simulada del filtro antibots quedan fuera de la conversión. Los registros anteriores a este cambio conservan su criterio histórico, que admitía el correo de respaldo de portada.

## Acciones totales · todas las visitas

Desde el 26 de diciembre de 2026 se cuentan los 18 tipos de acciones por día de Santiago y categoría de página, antes de elegir y también tras rechazar. El navegador envía solo página y evento a `/api/journey/count` sin cookies ni referente. El servidor suma los resultados de CRM. Cada acción incrementa un contador compartido en `website_daily_counts`. No se guarda una fila por acción, IP, identificador, hora, canal ni respuesta. El alojamiento puede mantener registros técnicos de conexión.

Los totales incluyen repeticiones y las acciones de sesiones autorizadas. No sumar ambos bloques ni deducir personas únicas o abandonos individuales de los totales. Los conteos comienzan con el despliegue y pueden faltar acciones por bloqueadores o problemas de red.

## Vistas únicas por página y sesión

En Equipo → Reportes → Analítica web, «Páginas visitadas con permiso» compara vistas totales y únicas de las mismas sesiones. Cada categoría de página cuenta una vez por sesión en el período seleccionado. Todas las fichas de Isapre comparten categoría. El resumen suma las vistas únicas de las distintas páginas. Por ejemplo, abrir la portada, recargar tres veces, visitar el cotizador y volver a la portada genera 6 vistas, 2 únicas y 1 sesión. El reporte calcula estos valores también para el historial de sesiones disponible. Los conteos anónimos se conservan aparte.

La cookie de sesión existente recuerda por separado qué páginas ya se midieron en GA4 y Meta. Se comparte entre pestañas y caduca tras 30 minutos sin actividad medida. Al rechazar se elimina. Cada herramienta exige su permiso y sus propias rutas habilitadas. Estos cambios externos rigen desde su publicación, sin modificar los datos anteriores.

Para usuarios únicos consulta «Total de usuarios» en GA4 para todo el período. No sumes usuarios diarios. El mismo visitante puede aparecer en varios dispositivos. El sistema interno no crea un identificador entre sesiones.

## Google Analytics 4

Se retiró Vercel Web Analytics. La integración en `lib/analytics/google-analytics.ts` se activa solo con `NEXT_PUBLIC_GA4_MEASUREMENT_ID` válido en producción y una aceptación que menciona Google Analytics. Mantener desactivada la medición mejorada del flujo web para evitar duplicados y capturas automáticas. Se excluyen los marcos, las fichas de Isapres y las áreas privadas. Solo se envían rutas públicas sin parámetros, títulos genéricos y eventos sin respuestas ni identificadores del CRM. Publicidad de Google y Google Signals desactivados en la etiqueta.

- En Informes → Eventos filtra por `unique_page_view` y consulta el recuento por página. Cuenta la primera vista de cada página en la sesión interna, que puede diferir de la sesión de Google. Es un evento adicional que incrementa el total de eventos. Para vistas estándar usa solo `page_view`.
- Vistas y clics mediante `page_view`, `quote_click`, `contact_click` y `schedule_click`.
- Formularios mediante `journey_start`, `step_1_complete`, `step_2_complete`, `submission_attempt` y `submission_error`.
- `generate_lead` requiere confirmación del CRM en portada o usuario asociado a la cotización guardada. Contrastar con el CRM, porque un bloqueo del navegador puede impedir el envío.
- Solo medición interna y Rechazar desactivan Google. La autorización anterior de Meta por sí sola no concede permiso para GA4. Revisar Informes → Tiempo real y probar con `node --import tsx scripts/test-ga4.ts`.

## Meta Pixel · adquisición e intención comercial

El aviso flota en la parte inferior sin bloquear el formulario y recuerda la aceptación en el mismo navegador durante 180 días, salvo que se borren las cookies. **Aceptar** habilita el recorrido por sesión y autoriza Meta Pixel en las páginas permitidas si está configurado. **Personalizar → Solo medición interna** guarda el recorrido sin autorizar el píxel. Se respetan las preferencias anteriores. **Rechazar** desactiva la sesión y Meta. Escape con el foco dentro del aviso inicial equivale a rechazar. Cerrar al personalizar una decisión previa la conserva. Después de elegir desaparece el aviso sin dejar un botón flotante. Para cambiar la elección, abre **Políticas → Cookies y retiro del consentimiento → Privacidad y medición**. El rechazo usa una cookie de sesión. Se vuelve a preguntar en una nueva entrada directa o externa, incluso con un rechazo antiguo, sin repetir el aviso al recargar o navegar internamente. El contacto para retirar el permiso figura en /politicas.

Un único píxel web con consentimiento publicitario. En el Administrador de eventos elige **Isapres Premium - Web → Probar eventos**. El panel interno muestra actividad del sitio. La recepción y la atribución publicitaria se comprueban en Meta.

| Evento | Disparador | Alcance de esta versión |
| --- | --- | --- |
| `PageView` | Primera carga elegible por página y sesión interna | Nosotros y Empresas |
| `ViewContent` | Visualización de esa página comercial | Nosotros y Empresas. Puede repetirse en recargas aunque se omita PageView. |
| `QuoteClick` | Clic en un enlace al cotizador | Personalizado. Solo desde las páginas habilitadas |
| `Contact` | Clic en un enlace de WhatsApp, teléfono o correo | Solo desde las páginas habilitadas. Mide intención de contacto |
| `FormStart` | Primer foco en un campo de portada | Preparado, desactivado |
| `Lead` | Respuesta exitosa de portada con `crmSaved` confirmado | Preparado, desactivado |

La configuración objetivo para las páginas comerciales usa `NEXT_PUBLIC_META_PIXEL_APPROVED_PATHS=/nosotros,/empresas` y `NEXT_PUBLIC_META_PIXEL_APPROVED_EVENTS=PageView,ViewContent,QuoteClick,Contact`. Requiere también `NEXT_PUBLIC_META_PIXEL_ID` y un despliegue tras cambiar las variables. Las listas vacías desactivan la integración. Para habilitar conversiones de portada, comprobar primero la categoría, diagnósticos y restricciones de la cuenta y la elegibilidad de esa página con formulario. Se requieren tanto la ruta como cada evento en las listas. Verificar recepción y disponibilidad para optimizar campañas por separado.

El sitio excluye del píxel el cotizador, las fichas de Isapres, los marcos incrustados y las vistas privadas. Filtra URL y referencias antes de cargar el script y desactiva la configuración automática. Los eventos se invocan sin campos del formulario, valores de cotización, información del plan ni identificadores del CRM. El navegador y el proveedor pueden transmitir metadatos de conexión y de página. [Condiciones de uso de datos de Meta](https://eventsmanager.facebook.com/business/data-privacy/compliance) · [Eventos estándar](https://developers.facebook.com/documentation/meta-pixel/reference).

## Analítica propia · 18 eventos

Con consentimiento de medición o publicidad, el sitio registra categorías en PostgreSQL mediante `/api/journey`. El servidor reserva `Lead` y `CrmError`. El informe administrativo entrega cifras agregadas. Las rutas cubren inicio, Nosotros, Empresas, Respaldo legal, fichas de Isapres y cotizador público.

| Evento | Qué permite identificar |
| --- | --- |
| `PageView` | Página visitada |
| `QuoteClick` | Intención de ir al cotizador |
| `Search` | Clic en calcular, opcional cuando ya hay resultados |
| `FilterApplied` | Uso de filtros |
| `PlanPdfView` | Apertura del visor del PDF |
| `PlanRequestOpened` | Apertura de la solicitud de un plan |
| `FormStart` | Primer foco en un campo del formulario |
| `FormStep1Completed`, `FormStep2Completed` | Avance tras validar cada paso de portada |
| `ValidationStep1`, `ValidationStep2`, `ValidationStep3` | Intentos bloqueados por validación. El formulario de solicitud del cotizador tiene un paso |
| `FormSubmitted` | Intento de envío tras la validación local |
| `SubmitError` | Fallo de red o respuesta de error al enviar |
| `CrmError` | El servidor no pudo confirmar el registro en el CRM |
| `Lead` | Registro confirmado. Máximo uno por formulario y sesión |
| `ContactClick` | Clic en WhatsApp, teléfono o correo |
| `ScheduleClick` | Salida hacia Calendly. La reserva queda sin confirmar |

## Cómo interpretar el panel

- Selecciona 7, 30 o 90 días. Compara las sesiones, los inicios de formulario, las sesiones con lead y la tasa de conversión por canal. Los datos dependen del consentimiento y de los eventos recibidos dentro del período.
- La cookie propia dura 30 minutos desde la última actividad medida y se comparte entre pestañas del mismo sitio. Mantiene una clave aleatoria y el primer canal. Al rechazar la medición se elimina. No se guardan URL, texto libre, valores de anuncios ni contenido de campos en la tabla del recorrido.
- Usa `utm_source=facebook&utm_medium=paid_social` o `utm_source=instagram&utm_medium=paid_social` para Meta Ads y `utm_source=google&utm_medium=cpc` para Google Ads. También se reconoce la presencia de identificadores de clic de Google. Un `fbclid` aislado no prueba que la visita sea pagada. Se distinguen además búsqueda, otras redes y campañas, WhatsApp, correo, referidos y tráfico directo. Las visitas sin etiquetas dependen del referente disponible.
- El embudo de portada sigue visita, inicio, pasos 1 y 2, envío y CRM. El del cotizador sigue visita, apertura de solicitud, inicio, envío y CRM. Calcular y filtrar son opcionales. Las barras cuentan sesiones únicas por etapa, incluso con entrada directa o pasos omitidos.
- La mediana es el tiempo transcurrido entre las primeras marcas recibidas de etapas consecutivas en orden. Puede incluir pausas. El guion indica falta de pares válidos. Los reintentos aparecen en las incidencias.
- Tras 30 minutos sin actividad, una sesión sin conversión suma un abandono en una sola etapa. Se usa la más avanzada de cada recorrido y, si hay dos, la alcanzada más recientemente. La tasa divide abandonos entre abandonos y avances. Las sesiones pendientes quedan fuera. Una conversión en el otro recorrido evita el falso abandono.
- Si hay validaciones repetidas, revisa el paso correspondiente. Si aparecen envíos sin lead, contrasta errores de envío y CRM. Una misma incidencia puede generar ambas señales. Para acciones publicitarias usa las cifras de Meta y para el resultado comercial usa el CRM. Evita sumar las cifras de ambos sistemas.

## Comprobación

Ejecuta `node --import tsx scripts/test-website-journey.ts`, `node --import tsx scripts/test-website-journey-api.ts` y `node --import tsx scripts/test-meta-pixel-scope.ts`. Las pruebas simulan el píxel. En producción revisa en Meta cada evento por separado con consentimiento publicitario, y contrasta en el panel el primer lead legítimo de cada formulario.

## Analítica de SmartPro

Solo el servidor del despliegue de producción con SMARTPRO_ANALYTICS_SECRET y el origen
https://isaprespremium.cl puede enviar a https://smartpro.cl/api/v1/analytics.
La credencial es exclusiva de escritura y debe mantenerse como variable sensible del servidor.
Retirarla en un nuevo despliegue o pausar la conexión desde SmartPro detiene el envío.
Las vistas previas quedan desactivadas. La prueba local usa exclusivamente clave de prueba,
NEXT_PUBLIC_SMARTPRO_LOCAL_PILOT=1 y servidores de bucle local.

Se requieren consentimiento de medición, autorización isp_smartpro_v1 y coincidencia de sesión.
Aceptar habilita el envío. Rechazar y Solo medición interna lo impiden. La medición de totales
sin consentimiento permanece en el sitio. El adaptador no comparte los identificadores internos,
los parámetros de búsqueda, los datos de contacto ni las respuestas del formulario.
Cada sesión utiliza un seudónimo propio. Visitantes no indica personas únicas entre sesiones.

El navegador solo origina interacciones. FormSubmitted indica intento. El servidor confirma
form_submitted y lead una vez por sesión y formulario al recibir el resultado de guardado.
El envío posterior a la respuesta admite un reintento con la misma clave de idempotencia.
Una caída prolongada puede dejar eventos sin registrar. Probar con node --import tsx scripts/test-smartpro.ts.
