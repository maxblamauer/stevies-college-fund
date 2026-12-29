/**
 * Stevies College Fund: send BMO purchase alerts from this Gmail account to the app.
 *
 * Settings › Automatic purchases gives you this script with your own key filled in.
 * Paste it into a new project at https://script.google.com, then run setup() once.
 * After that it checks every 10 minutes. It only reads emails from bmo.com.
 */

const ENDPOINT = '__ENDPOINT__';
const KEY = '__KEY__';

// After a purchase alert is in the app: true moves it out of the inbox (it stays in All Mail).
// Other BMO emails, like statement notices, are left where they are.
const ARCHIVE_AFTER_IMPORT = true;

const SEARCH = 'from:bmo.com newer_than:2d';
const DONE_PROPERTY = 'importedMessageIds';

/** Run once: checks now and then every 10 minutes. */
function setup() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'importAlerts')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('importAlerts').timeBased().everyMinutes(10).create();
  importAlerts();
}

/** Stops the automatic checks. */
function stop() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'importAlerts')
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

function importAlerts() {
  const props = PropertiesService.getScriptProperties();
  const done = JSON.parse(props.getProperty(DONE_PROPERTY) || '[]');
  const doneSet = new Set(done);

  for (const thread of GmailApp.search(SEARCH, 0, 50)) {
    let threadDone = true;
    let isPurchase = false;
    for (const message of thread.getMessages()) {
      const id = message.getId();
      if (doneSet.has(id)) continue;

      const response = UrlFetchApp.fetch(ENDPOINT, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + KEY },
        payload: JSON.stringify({
          id: id,
          date: message.getDate().toISOString(),
          from: message.getFrom(),
          subject: message.getSubject() || '',
          text: (message.getPlainBody() || '').slice(0, 50000),
        }),
        muteHttpExceptions: true,
      });
      const code = response.getResponseCode();

      if (code === 401) {
        console.error('The app no longer accepts this key. Set it up again in Settings › Automatic purchases.');
        saveDone(props, done);
        return;
      }
      if ((code >= 200 && code < 300) || code === 400) {
        // 400 means the app can never read this email, so don't keep sending it
        done.push(id);
        doneSet.add(id);
        const status = code === 400 ? '' : (JSON.parse(response.getContentText() || '{}').status || '');
        if (status === 'added' || status === 'duplicate') isPurchase = true;
        console.log(message.getSubject() + ': ' + response.getContentText());
      } else {
        threadDone = false;
        console.warn('Will try again later (' + code + '): ' + message.getSubject());
      }
    }
    if (threadDone && isPurchase && ARCHIVE_AFTER_IMPORT) thread.moveToArchive();
  }
  saveDone(props, done);
}

function saveDone(props, done) {
  // Only the last few hundred are needed: the search looks back 2 days
  props.setProperty(DONE_PROPERTY, JSON.stringify(done.slice(-300)));
}
