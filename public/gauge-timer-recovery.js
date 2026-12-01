for (const panel of document.querySelectorAll('[data-timer-recovery]')) {
 const form = panel.querySelector('.g-form')
 const status = panel.querySelector('[data-timer-status]')
 const button = form.querySelector('button')
 const { key, mode, stopWallTime, stopOffset } = form.elements
 const storageId = `gauge:timer-recovery:${panel.dataset.timerRecovery}`
 let pending

 const show = message => {
  status.hidden = false
  status.textContent = message
 }
 const waiting = () => show(navigator.onLine
  ? 'Review the stop time and confirm again to save it.'
  : 'Stop time held in this tab. Reconnect, then confirm again to save it.')

 try {
  pending = JSON.parse(sessionStorage.getItem(storageId))
 } catch {
  // The in-page form still works if browser storage is unavailable.
 }
 if (pending) {
  mode.value = pending.mode
  stopWallTime.value = pending.stopWallTime
  stopOffset.value = pending.stopOffset
  waiting()
 }
 window.addEventListener('online', () => { if (pending && !button.disabled) waiting() })

 form.addEventListener('submit', async event => {
  event.preventDefault()
  if (button.disabled) return
  const values = { mode: mode.value, stopWallTime: stopWallTime.value, stopOffset: stopOffset.value }
  const same = pending && Object.keys(values).every(field => pending[field] === values[field])
  key.value = same ? pending.key : crypto.randomUUID()
  pending = { ...values, key: key.value }
  try { sessionStorage.setItem(storageId, JSON.stringify(pending)) } catch { /* Keep the draft on the page. */ }
  if (!navigator.onLine) { waiting(); return }

  button.disabled = true
  show('Saving confirmed time…')
  try {
   const response = await fetch('/api/gauge/command', { method: 'POST', body: new FormData(form) })
   if (!response.ok) {
    const result = await response.json()
    show(result.error || 'Could not confirm time. Reopen Time and review the timer before retrying.')
    return
   }
   try { sessionStorage.removeItem(storageId) } catch { /* The server has saved the time. */ }
   pending = null
   location.assign('/app/time?saved=1')
  } catch {
   waiting()
  } finally {
   button.disabled = false
  }
 })
}
