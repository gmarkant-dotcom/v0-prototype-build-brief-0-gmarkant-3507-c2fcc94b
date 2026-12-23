/** What the import panel says when connecting a mailbox did not finish. The value travels in the
 *  address (?email_error=...), so only these are ever shown: never text from the address itself. */
export const MAILBOX_CONNECT_ERRORS = {
  connection_failed: "We could not connect your mailbox. Nothing was saved. Please try again.",
  not_matched:
    "We could not confirm that this connection was started from your account, so nothing was saved. Please connect your mailbox again from this page.",
  cancelled: "You did not finish connecting your mailbox. Nothing was saved.",
} as const

export type MailboxConnectError = keyof typeof MAILBOX_CONNECT_ERRORS

export function mailboxConnectErrorMessage(value: string | null | undefined): string | null {
  return value && Object.hasOwn(MAILBOX_CONNECT_ERRORS, value) ? MAILBOX_CONNECT_ERRORS[value as MailboxConnectError] : null
}
