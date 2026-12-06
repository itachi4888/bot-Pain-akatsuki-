# Pain | Akatsuki

Bot de WhatsApp para grupos, con Baileys y comandos con prefijo `.`. Por defecto no responde ni procesa eventos en grupos hasta que el Dueño o el bot active cada uno con `.pain`. Solo admite cinco grupos activos a la vez. Los puestos y los contadores de disciplina son globales; la activación y la bienvenida son independientes por grupo.

## Requisitos e instalación

- Node.js 20.9 o superior (se recomienda Node.js 22).
- FFmpeg en el PATH para convertir el audio de la presentación (Docker ya lo incluye).
- Una cuenta de WhatsApp para el bot y otra para el Dueño, con sus números internacionales sin `+` ni espacios.
- Para reuniones y expulsiones, el bot debe ser administrador del grupo.

```sh
npm ci
BOT_NUMBER=584244494407 OWNER_NUMBER=584247771355 npm start
```

Los números indicados son también los valores por defecto configurables al principio de `index.js`. En el primer inicio aparece en consola el código de emparejamiento de 8 caracteres. En el WhatsApp del número del bot, abre **Dispositivos vinculados**, elige vincular con número de teléfono e introduce el código. No compartas el código ni el directorio de credenciales. El reinicio solicitado por WhatsApp tras la vinculación se gestiona automáticamente. Si la sesión se cierra desde WhatsApp, detén el bot, elimina únicamente `data/auth` y reinícialo para volver a vincular.

## Hosting y datos

El bot abre un servidor HTTP ligero en `0.0.0.0` y el puerto indicado por `PORT` (por defecto, 10000), compatible con la detección de puerto de Render. Responde `Pain está activo` con código 200; esta respuesta confirma que el proceso HTTP está activo, no que WhatsApp esté conectado. Algunas plataformas suspenden servicios gratuitos o no ofrecen discos persistentes: comprueba sus condiciones antes de elegirlas. No hay garantía de funcionamiento 24/7 en planes que duermen o detienen procesos.

`DATA_DIR` permite cambiar el directorio de datos; por defecto es `./data`. Contiene `grupos.json`, `miembros.json`, `disciplina.json`, `perfiles.json`, `clanes.json`, `juegos.json` y `auth/`, que se crean automáticamente. **Los archivos locales de un contenedor son efímeros**: para conservar datos y sesión entre despliegues o reemplazos, monta un volumen persistente escribible en `DATA_DIR`. Un servicio sin disco persistente perderá esos archivos. Usa una sola instancia: los archivos no están diseñados para acceso concurrente entre réplicas. Haz copias de seguridad privadas del volumen.

Ejemplo con Docker:

```sh
docker build -t pain-akatsuki .
docker run -d --name pain --restart unless-stopped \
  -e BOT_NUMBER=584244494407 -e OWNER_NUMBER=584247771355 \
  -v pain-data:/app/data pain-akatsuki
docker logs -f pain
```

Si configuras `AUTH_DIR` por separado, también debe estar en almacenamiento persistente. El usuario `node` del contenedor debe poder escribir en el volumen.

## Copias manuales por WhatsApp

Solo el Dueño o el bot pueden solicitar `.respaldo`, desde su chat privado o desde un grupo activo. Los comandos propios recientes se procesan también si WhatsApp los entrega como eventos `append`; no se reejecuta el historial antiguo. Los documentos JSON del directorio de datos se envían al chat privado del solicitante, sin incluir `auth/` ni `creds.json`. Para restaurar, responde en WhatsApp a un documento recibido del respaldo con `.restaurar`; el archivo se valida y se recarga inmediatamente. El límite de restauración es de 10 MB por archivo. Las copias pueden contener datos personales: guárdalas de forma privada.

El respaldo es manual y no incluye la sesión de WhatsApp. No reemplaza un volumen persistente: tras perder el almacenamiento efímero tendrás que volver a vincular la cuenta antes de restaurar y los cambios desde la última copia se perderán.

## Multimedia

Las nueve ilustraciones de los bijū están incluidas en `media/bijuus/`. Al invocar una bestia se envía su imagen y la información en un mensaje espaciado; si la imagen falla, se envía el texto igualmente. Son imágenes de referencia tomadas de páginas externas; consulta sus fuentes y la nota sobre derechos en `media/README.md`.

El menú puede usar opcionalmente `media/pain_menu.jpg`; la imagen y el menú se envían juntos en un solo mensaje, con espacio entre comandos. Si la imagen no está disponible o falla su envío, se envía el menú como texto. Para el audio, coloca el archivo en `media/pain_akatsuki.mp3` **antes de construir o desplegar**. Las rutas predeterminadas se resuelven desde la carpeta del proyecto, no desde el directorio desde el que se inicia el proceso. También puedes establecer `SPEECH_AUDIO_PATH` a la ruta de un archivo accesible para el proceso (por ejemplo, en un volumen montado). En Docker, reconstruye la imagen si añades el archivo al repositorio, o monta el archivo en un volumen y configura esa variable. Verifica las mayúsculas y que el usuario del proceso tenga permiso de lectura.

El archivo local tiene prioridad. Si no existe el archivo predeterminado, se intenta el enlace de Myinstants proporcionado; el hosting debe poder acceder a él. FFmpeg convierte el MP3 a Ogg/Opus mono antes de enviarlo como nota de voz (`ptt: true`, `mimetype: audio/ogg; codecs=opus`); el archivo MP3 original no se modifica. FFmpeg debe incluir el codificador `libopus` (la imagen Docker lo incluye). Si configuras `SPEECH_AUDIO_PATH` y ese archivo no existe, el error se registra en vez de usar el enlace. Instala FFmpeg para ejecución fuera de Docker, o especifica su ejecutable con `FFMPEG_PATH`. Si la conversión o el envío falla, la presentación de texto se conserva y el error aparece en los registros. La reproducción real depende de WhatsApp y del archivo de origen.


## Groq y conversación

Configura `GROQ_API_KEY` como variable secreta en Render o Docker; no la compartas ni la subas al repositorio. El bot usa la API oficial `https://api.groq.com/openai/v1/chat/completions`: primero `openai/gpt-oss-120b` y después `openai/gpt-oss-20b`. Si ambos fallan y queda tiempo, consulta `https://api.groq.com/openai/v1/models` y prueba el primer modelo de chat activo reconocido que no haya intentado. La API no garantiza metadatos de modalidad: se reconocen familias de texto conocidas o capacidades explícitas de chat; se excluyen audio, moderación y modelos desconocidos para no enviar conversaciones a un modelo inadecuado. Ante HTTP 401 se detiene, ya que cambiar el modelo no arregla una clave inválida. Todo comparte el mismo plazo de cuatro segundos; si no se obtiene una respuesta válida se usan las respuestas clásicas. Los modelos alternativos pueden tener cuotas, costos o políticas diferentes; consulta [modelos y disponibilidad](https://console.groq.com/docs/models) y los límites de tu cuenta. Reinicia o redespliega tras configurar la variable.

En grupos activos solo `.lider pain [texto]`, `.liderpain [texto]` y `.pain-sama [texto]` activan la conversación. Una cita por sí sola no activa la IA. Se conservan en memoria hasta cinco intercambios por usuario y grupo durante 30 minutos; se pierden al reiniciar y no forman parte de los respaldos. Groq recibe el texto, rango, clan, dúo, personaje e historial reciente; para acciones recibe el resultado y contexto de participantes y personajes. **Estos datos salen del servidor hacia Groq**; informa a los participantes antes de habilitarlo.

En los registros de Render busca líneas `Groq:` para diagnosticar HTTP, límites, red o respuestas descartadas; la clave se oculta. Revisa los registros antes de compartirlos. La IA solo añade comentarios, no modifica resultados ni acciones, y los comandos institucionales y las listas mantienen sus respuestas fijas. Para favorecer la variedad, se alternan perspectivas y se comparan los comentarios recientes por acción y grupo (y las respuestas recientes en conversación); ante un duplicado Groq recibe una segunda oportunidad dentro del mismo plazo. La memoria es acotada, temporal y se pierde al reiniciar. Si se repite o falla, se usa el texto clásico, que puede repetirse. La creatividad, el uso correcto de técnicas y la ausencia absoluta de repeticiones no pueden garantizarse: las narraciones dependen del modelo y pueden contener errores; los resultados oficiales siguen siendo los del bot.

## Comandos

- `.pain`: el Dueño o la cuenta del bot activa o desactiva el grupo actual.
- `.diario` otorga 75 Ryō cada 24 horas; `.trabajar` o `.patrullar`, 15 Ryō cada 8 horas, o 20 Ryō si el usuario pertenece a un clan existente. `.cartera` / `.balance [@usuario]` consulta el saldo y `.donar @usuario [cantidad]` transfiere Ryō.
- `.tienda` muestra los artículos: `.buyperdon` (1400 Ryō), `.buytitulo [texto]` (2500 Ryō, máximo 25 caracteres) y `.buyrango` (3000 Ryō, solo hasta A). Completar una misión otorga 100 Ryō. El ticket evita la expulsión al alcanzar cinco sanciones y deja cuatro.
- La promoción a S+ y `.reglas` anuncian la evaluación de antigüedad para un posible ascenso a administrador; el bot no concede ese cargo automáticamente.
- `.top` / `.jerarquia`: clasificación global de usuarios registrados y participantes del grupo actual, por rango, méritos y Ryō, en ese orden.
- `.quitarlogro @usuario [número]`: Dueño, bot, administradores o miembros asignados; elimina el logro indicado por su número en el perfil.
- `.crearclan [nombre]` / `.eliminarclan [nombre]`: solo el Dueño o el bot; permite crear hasta diez clanes globales y eliminarlos, limpiando sus referencias en los perfiles.
- `.clanes`, `.clan [nombre]`, `.unirmeclan [nombre]`, `.salirclan`: públicos en grupos activos. Cada usuario solo puede pertenecer a un clan; debe salir antes de cambiar. Los clanes y sus miembros son globales, no independientes por grupo.
- `.reclutar @usuario [clan]` y `.asignarliderclan [clan] @usuario`: solo Dueño o bot. Incorporan al usuario al clan, cambiándolo de su clan anterior si corresponde; el segundo lo designa líder. Un líder que sale o es trasladado pierde el cargo anterior.
- `.emblemaclan [clan]`: Dueño, bot o líder del clan, respondiendo a una imagen JPEG, PNG o WebP de hasta 5 MB (máximo 16 megapíxeles). Si se omite el nombre se usa el clan propio. Solo el líder paga 100 Ryō; no se cobra si la imagen falla. Se comprime a JPEG y se guarda en `clanes.json`, incluido en las copias. `.clan` muestra el líder y el emblema en un solo mensaje.
- `.reunion [clan]`: Dueño, bot o líder de ese clan; menciona únicamente a miembros del clan presentes en el grupo. Si no se puede verificar la lista de participantes, no se convoca.
- Para mantener coherencia al restaurar, usa `clanes.json` y `perfiles.json` de la misma copia; restaurarlos es una operación por archivo, no simultánea.
- `.profile` / `.perfil [@usuario]`, `.historial [@usuario]`, `.misiones`, `.reglas`: públicos. Rango, economía, medallas y logros son globales; las misiones activas son independientes por grupo.
- `.subirrango`, `.bajarrango` y `.rango [E/D/C/B/A/S/S+]` solo pueden usarlos el Dueño o el bot. `.medalla`, `.quitarmedalla`, `.logro`, `.mision` y `.completarmision` requieren Dueño, bot, administrador o miembro asignado. Menciona o cita al destinatario; para eliminar una medalla usa su número en el perfil. Para recibir o completar misiones, un ninja debe pertenecer a un dúo o tener rango A, S o S+. Una misión activa debe completarse antes de asignar otra en el mismo grupo. La fecha de ingreso se registra al detectar por primera vez al usuario en un grupo activo o cuando se incorpora; para perfiles anteriores sin fecha se usa su primer contacto tras la actualización, ya que no hay datos históricos.
- `.menu`, `.equipo`, `.presentacion`, `.presentar`, `.akatsuki`, `.info [personaje]`, `.llegue`, `.me retiro`, `.rw [texto]`: disponibles para todos en grupos activos.
- `.asignar Itachi @usuario`, `.quitar Itachi`: Dueño, administradores del grupo o miembros asignados; se admite mencionar o citar al asignar. Puestos: Itachi, Konan, Kisame, Deidara, Sasori, Hidan, Kakuzu, Obito, Zetsu, Orochimaru, Madara, Sasuke y Nagato. Cada persona ocupa como máximo un puesto.
- `.bienvenida`, `.empezar reunion`, `.terminar reunion`, `.convocacion`, `.expulsar @usuario`, `.kick @usuario`, `.expulsar de akatsuki @usuario`, `.sancion @usuario`, `.merito @usuario`, `.quitar sancion @usuario`: Dueño, administradores del grupo o miembros asignados. Para acciones sobre usuarios se acepta mención o respuesta citada.

## Dúos, Bijuus y vigilancia

- `.crearduo [nombre]` / `.crear duo [nombre]`, `.entrarduo [nombre]` / `.entrar duo [nombre]`, `.salirduo` / `.salir duo` y `.duos`: públicos en grupos activos. Los dúos son globales, admiten hasta dos miembros y una persona solo puede pertenecer a uno.
- `.invocarbijuu` / `.invocar bijuu`: Dueño o bot; una bestia activa por grupo. `.sellar`: público para miembros de un dúo o ninjas de rango A, S o S+, con espera de 60 segundos entre intentos por usuario y grupo. La recompensa es 200 Ryō por cola; el compañero recibe un bono adicional del 25 %.
- `.duelo @usuario [cantidad]` y `.aceptar`: públicos. El reto dura dos minutos y se comprueba nuevamente el saldo al aceptarlo; no se inmoviliza antes. La diferencia de rango modifica la probabilidad de victoria en cuatro puntos porcentuales por escalón. Las apuestas se transfieren del perdedor al ganador.
- `.cazarrecompensas @usuario [cantidad]`: Dueño, bot, administradores o miembros asignados; `.recompensas` es público. La recompensa se crea en el mercado negro sin descontarla al administrador, se acumula por grupo y se cobra al derrotar al objetivo en un duelo.
- `.vigilancia`: Dueño, bot, administradores o miembros asignados. Detecta invitaciones a grupos y canales de WhatsApp; requiere que el bot sea administrador para eliminarlas. Si no puede borrar el mensaje, avisa y registra la falta. La vigilancia añade directamente una sanción aunque el usuario tenga méritos; los tickets de perdón y la protección del Dueño y el bot siguen vigentes. Si no se puede verificar la autoridad o el número de un remitente con identidad LID, no se sanciona.
- `.grupos` y `.apagar [número]`: Dueño o bot, en grupos o privado. `.apagar` utiliza la última lista solicitada por esa cuenta; consulta `.grupos` otra vez para actualizarla.

Los resultados de combates y capturas se registran junto a los datos del juego en `juegos.json`, incluido en los respaldos. Una transacción interrumpida de combate, captura, consumo de ticket o eliminación de clan se recupera al reiniciar si el volumen de datos se conserva. Los respaldos siguen siendo manuales: para mantener coherencia, restaura los archivos de una misma copia, incluidos `perfiles.json` y `juegos.json`.

Los méritos y sanciones se compensan mutuamente. Al alcanzar cinco sanciones se intenta expulsar al usuario y se reinicia el contador solo si WhatsApp confirma la expulsión. Si falla, el contador permanece en cinco para permitir un nuevo intento; el Dueño y el bot nunca son expulsados. La resolución de identidades LID depende de los datos disponibles en Baileys: si WhatsApp no proporciona el vínculo entre LID y número, puede ser necesario volver a mencionar al usuario o esperar a que se resuelva. Por seguridad, no se expulsa a un participante cuya identidad no pueda verificarse como distinta del Dueño y del bot. Ambos tienen la misma autoridad para comandos; las acciones de grupo siguen requiriendo que WhatsApp reconozca al bot como administrador cuando corresponda.

Ejecuta `npm test` para las pruebas locales. Estas usan un cliente simulado y no sustituyen la verificación con una cuenta y grupo reales. El uso de bibliotecas no oficiales puede estar sujeto a las políticas de WhatsApp.
