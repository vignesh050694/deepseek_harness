/**
 * The copy control both browser-owned dialogs use: it puts exactly the text
 * beside it on the clipboard, and says so for a moment afterwards.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconCheckOutline16, IconCopyOutline16, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'

/** How long the control reports a completed copy. */
const CONFIRMATION_MS = 1500

/**
 * A control that copies one exact string.
 * @param props.text - the exact text to copy.
 * @param props.label - the control's resting label, which is also its accessible name.
 * @param props.copiedLabel - the label shown while the copy is confirmed.
 * @param props.className - the owning dialog's class, which is where the control's placement lives.
 * @returns the copy control.
 */
export function CopyButton({ text, label, copiedLabel, className }: {
  text: string
  label: string
  copiedLabel: string
  className: string | undefined
}) {
  const [copied, setCopied] = useState(false)
  // A copy landing after the dialog closed would set state on an unmounted
  // component, so the timer is owned and cleared here.
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => { window.clearTimeout(timer.current) }, [])
  // A browser that refuses the write answers `false` rather than rejecting, and
  // that answer is the whole handling: the text stays on screen and selectable,
  // so there is nothing for the control to report.
  const onCopy = useCallback(() => {
    void writeClipboard(text).then((accepted) => {
      if (!accepted) return
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => { setCopied(false) }, CONFIRMATION_MS)
    })
  }, [text])
  return (
    <button type="button" className={className} onClick={onCopy} aria-label={label}>
      {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  )
}
