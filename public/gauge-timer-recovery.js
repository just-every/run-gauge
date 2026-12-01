for (const panel of document.querySelectorAll('[data-timer-recovery]')) {
 const form = panel.querySelector('.g-form')
 const discard = panel.querySelector('[data-timer-discard]')
 const discardForm = discard.querySelector('form')
 const status = panel.querySelector('[data-timer-status]')
 const buttons = [form.querySelector('button'), discardForm.querySelector('button')]
 const { mode, stopWallTime, stopOffset } = form.elements
 const storageId = `gauge:timer-recovery:${panel.dataset.timerRecovery}`
 let pending

 const show = message => {
  status.hidden = false
  status.textContent = message
 }
 const waiting = () => {
  if (pending.mode === 'discard') {
   show(navigator.onLine ? 'Confirm discard again to end the timer.' : 'Discard choice held in this tab. Reconnect, then confirm discard again.')
  } else {
   show(navigator.onLine ? 'Review the stop time and confirm again to save it.' : 'Stop time held in this tab. Reconnect, then confirm again to save it.')
  }
 }

 try {
  pending = JSON.parse(sessionStorage.getItem(storageId))
 } catch {
  // The in-page form still works if browser storage is unavailable.
 }
 if (pending) {
  if (pending.mode === 'discard') discard.open = true
  else {
   mode.value = pending.mode
   stopWallTime.value = pending.stopWallTime
   stopOffset.value = pending.stopOffset
  }
  waiting()
 }
 window.addEventListener('online', () => { if (pending && !buttons[0].disabled) waiting() })

 panel.addEventListener('submit', async event => {
  const submitted = event.target
  if (submitted !== form && submitted !== discardForm) return
  event.preventDefault()
  if (buttons[0].disabled) return
  const values = submitted === discardForm
   ? { mode: 'discard' }
   : { mode: mode.value, stopWallTime: stopWallTime.value, stopOffset: stopOffset.value }
  const same = pending && Object.keys(values).every(field => pending[field] === values[field])
  const { key } = submitted.elements
  key.value = same ? pending.key : crypto.randomUUID()
  pending = { ...values, key: key.value }
  try { sessionStorage.setItem(storageId, JSON.stringify(pending)) } catch { /* Keep the draft on the page. */ }
  if (!navigator.onLine) { waiting(); return }

  for (const button of buttons) button.disabled = true
  show(submitted === discardForm ? 'Discarding timer…' : 'Saving confirmed time…')
  try {
   const response = await fetch('/api/gauge/command', { method: 'POST', body: new FormData(submitted) })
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
   if (pending) for (const button of buttons) button.disabled = false
  }
 })
}
