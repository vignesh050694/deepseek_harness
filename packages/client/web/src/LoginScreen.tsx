/**
 * Pre-app login screen: the first face a signed-out visitor sees. The
 * username/password pair is present but disabled — username/password sign-in
 * is not enabled yet — and the enabled action runs the real GitHub OAuth
 * device flow: it shows the user code with a shortcut to GitHub's
 * device-activation page, keeps waiting while the visitor approves, and
 * reports an expired or rejected flow for another attempt. Pure kernel
 * presentation: props in, callbacks out, no plugin dependencies.
 */
import { useSyncExternalStore, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button, IconBranchOutline16, IconCheckOutline14,
  IconCopyOutline16, IconLoadingOutline16, IconRightUpOutline14,
  IconWarningOutline16, Input, SoftwareFactoryIcon,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { KernelSignal } from './loader-status.ts'
import type { LoginFlowState } from './login-flow.ts'
import css from './LoginScreen.module.css'

/** Login screen props: the connect gesture, its cancellation, and its live stage. */
export interface LoginScreenProps {
  /** Start (or restart) the GitHub connect flow. */
  onConnect: () => void
  /** Cancel an in-flight flow and return to the form. */
  onCancelFlow: () => void
  /** Live flow state written by the boot chain's driver. */
  flow: KernelSignal<LoginFlowState>
}

/** The disabled credentials pair, shared by every stage. */
function DisabledCredentials(): ReactNode {
  return (
    <>
      <label className={css.field}>
        <span className={css.fieldLabel}>Username</span>
        <Input
          type="text"
          placeholder="Username"
          autoComplete="username"
          disabled
          title="Username sign-in is coming soon"
        />
      </label>
      <label className={css.field}>
        <span className={css.fieldLabel}>Password</span>
        <Input
          type="password"
          placeholder="Password"
          autoComplete="current-password"
          disabled
          title="Username sign-in is coming soon"
        />
      </label>
    </>
  )
}

/** Copy button with a short "Copied" confirmation and check icon. */
function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="outline"
      size="sm"
      className={css.copyButton}
      icon={copied ? <IconCheckOutline14 size={14} className={css.copiedIcon} /> : <IconCopyOutline16 size={14} />}
      onClick={() => {
        void navigator.clipboard.writeText(code).then(
          () => { setCopied(true); window.setTimeout(() => { setCopied(false) }, 2000) },
          () => { /* Clipboard can be denied; the code stays readable beside the button. */ },
        )
      }}
    >
      {copied ? 'Copied' : 'Copy code'}
    </Button>
  )
}

/**
 * Render the login screen.
 * @param props - the flow inputs.
 * @returns the login element tree.
 */
export function LoginScreen({ onConnect, onCancelFlow, flow }: LoginScreenProps) {
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot)
  return (
    <div className={css.login}>
      <div className={css.card}>
        <div className={css.brand}>
          <SoftwareFactoryIcon className={css.fish} size={32} />
          <span className={css.wordmark}>CADENCE FACTORY</span>
        </div>

        {state.stage === 'code' ? (
          <div className={css.flowBody}>
            <div className={css.headerArea}>
              <h1 className={css.title}>Connect with GitHub</h1>
              <p className={css.subtitle}>Authorize this device to access your Cadence workspace.</p>
            </div>

            <div className={css.stepsList}>
              <div className={css.stepItem}>
                <span className={css.stepNumber}>1</span>
                <div className={css.stepContent}>
                  <span className={css.stepText}>Open the GitHub activation page:</span>
                  <a
                    className={css.actionLink}
                    href={state.verificationUri}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>github.com/login/device</span>
                    <IconRightUpOutline14 size={12} />
                  </a>
                </div>
              </div>

              <div className={css.stepItem}>
                <span className={css.stepNumber}>2</span>
                <div className={css.stepContent}>
                  <span className={css.stepText}>Enter this one-time code:</span>
                  <div className={css.codeBox}>
                    <code className={css.userCode}>{state.userCode}</code>
                    <CopyCode code={state.userCode} />
                  </div>
                </div>
              </div>
            </div>

            <div className={css.statusRow}>
              <span className={css.pulseDot} />
              <span className={css.waiting}>Waiting for you to authorize…</span>
            </div>

            <div className={css.footerActions}>
              <Button variant="ghost" size="sm" onClick={onCancelFlow}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <div className={css.headerArea}>
              <h1 className={css.title}>Sign in</h1>
              <p className={css.subtitle}>Welcome to DeepSeek Cadence Factory</p>
            </div>

            {state.stage === 'error' && (
              <div className={css.errorBanner} role="alert">
                <IconWarningOutline16 size={16} className={css.errorIcon} />
                <span className={css.errorText}>{state.message}</span>
              </div>
            )}

            <form className={css.form} onSubmit={(event) => { event.preventDefault() }}>
              <DisabledCredentials />
              <div className={css.divider}>
                <span className={css.dividerText}>or authenticate with</span>
              </div>
              <Button
                variant="primary"
                size="md"
                className={css.connectButton}
                icon={state.stage === 'starting' ? <IconLoadingOutline16 size={16} className={css.spinnerIcon} /> : <IconBranchOutline16 size={16} />}
                onClick={onConnect}
                disabled={state.stage === 'starting'}
              >
                {state.stage === 'starting' ? 'Contacting GitHub…' : 'Connect to GitHub'}
              </Button>
            </form>
            <p className={css.hint}>
              Direct username &amp; password sign-in is coming soon. Authenticate securely via GitHub OAuth to continue.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
