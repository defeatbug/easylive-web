import { useState } from 'react'
import { useImeGuard } from '../lib/ime'

/**
 * 交互（按需求定的）：
 *   · 点表情 → 把该表情**追加到输入框**，接着可以继续编辑或点发送；**不直接发送**；
 *   · 输入框**没有 placeholder**：提示文字会让人误以为必须输入才能发；
 *   · 点互动 → 立刻发一条随机的小花/小动作，对方也能看到（走信令面广播）。
 */
const PICKER_EMOJIS = ['👍', '👏', '❤️', '😂', '🎉', '🤔', '😮', '🙏']
/** 互动动效：每次随机挑一个，"小红花和一些小动作" */
const ACTION_EMOJIS = ['🌹', '🌸', '👏', '🎉', '✨']

export function ReactionDock({
  onSend,
  disabled,
}: {
  /** emoji + 可选文字（有文字就是弹幕）+ kind='action' 表示互动动效 */
  onSend: (emoji: string, text?: string, kind?: 'action') => void
  disabled?: boolean
}) {
  const [draft, setDraft] = useState('')
  const ime = useImeGuard()

  const send = () => {
    if (disabled) return
    const text = draft.trim()
    onSend('💬', text || undefined)
    setDraft('')
  }

  const sendAction = () => {
    const emoji = ACTION_EMOJIS[Math.floor(Math.random() * ACTION_EMOJIS.length)]
    onSend(emoji, undefined, 'action')
  }

  return (
    <div className="reaction-dock-panel">
      <div className="reaction-dock-emojis">
        {PICKER_EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            className="reaction-dock-emoji"
            title={`填入 ${e}`}
            onClick={() => setDraft((d) => d + e)}
          >
            {e}
          </button>
        ))}
        <button
          type="button"
          className="reaction-dock-emoji reaction-action"
          title="互动：随机送出一朵小花"
          onClick={sendAction}
          disabled={disabled}
        >💐</button>
      </div>
      <div className="reaction-dock-input-row">
        {/* 按需求：**不放 placeholder**（提示文字会让人以为必须先输入） */}
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onKeyDown={(event) => {
            // 中文输入法回车是"确认候选词"，不能当发送
            if (event.key !== 'Enter' || ime.isImeEnter(event)) return
            if (!draft.trim()) return
            send()
          }}
          maxLength={60}
          aria-label="弹幕内容"
          className="reaction-dock-input"
        />
        <button
          type="button"
          className="reaction-dock-send"
          onClick={send}
          disabled={disabled || !draft.trim()}
        >发送</button>
      </div>
    </div>
  )
}
