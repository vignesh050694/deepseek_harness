/**
 * StoryChatTab: Dynamic agent conversation & instruction composer for a story.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryChatTab
 */

import { useMemo, useState } from 'react'
import type { ProjectStory } from '@deepseek-ai/dsh-project-management/client'
import {
  buildDynamicAgentReply,
  buildDynamicPlan,
} from './story-execution-engine.ts'
import type { ChatMessage } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

interface StoryChatTabProps {
  story: ProjectStory
  onSendMessage?: (msg: string) => void
}

export function StoryChatTab({ story, onSendMessage }: StoryChatTabProps) {
  const plan = useMemo(() => buildDynamicPlan(story), [story])

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'msg-1',
      sender: 'system',
      text: `Story initialized for target repository: ${story.repository ?? 'Primary'} on branch [${story.branch ?? 'main'}]. Detected runtime: ${plan.language}.`,
      timestamp: new Date(story.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
    {
      id: 'msg-2',
      sender: 'user',
      text: story.description || story.title,
      timestamp: new Date(story.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
    {
      id: 'msg-3',
      sender: 'agent',
      text: `I have analyzed requirement: "${story.title}". Drafted implementation in ${plan.targetFiles[0]?.path ?? 'main.py'} with automated test verification in ${plan.targetFiles[1]?.path ?? 'test_main.py'}. Provide any additional constraints, edge cases, or adjustments below.`,
      timestamp: new Date(story.createdAt + 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ])

  const [input, setInput] = useState('')

  const handleSend = () => {
    const trimmed = input.trim()
    if (!trimmed) return

    onSendMessage?.(trimmed)

    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      timestamp: nowStr,
    }

    const replyText = buildDynamicAgentReply(trimmed, story, plan)

    const agentReply: ChatMessage = {
      id: `msg-${Date.now() + 1}`,
      sender: 'agent',
      text: replyText,
      timestamp: nowStr,
    }

    setMessages(prev => [...prev, userMsg, agentReply])
    setInput('')
  }

  return (
    <div className={css.chatContainer}>
      <div className={css.chatMessages}>
        {messages.map(msg => (
          <div
            key={msg.id}
            className={
              msg.sender === 'user'
                ? css.userMessageRow
                : msg.sender === 'agent'
                  ? css.agentMessageRow
                  : css.systemMessageRow
            }
          >
            <div className={css.messageBubble}>
              <div className={css.messageHeader}>
                <span className={css.messageSender}>
                  {msg.sender === 'user' ? 'You' : msg.sender === 'agent' ? 'DeepSeek Agent' : 'System'}
                </span>
                <span className={css.messageTime}>{msg.timestamp}</span>
              </div>
              <div className={css.messageBody}>{msg.text}</div>
            </div>
          </div>
        ))}
      </div>

      <div className={css.chatComposer}>
        <input
          type="text"
          className={css.chatInput}
          placeholder="Type an instruction, constraint, or clarification for the agent..."
          value={input}
          onChange={(e) => { setInput(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleSend()
            }
          }}
        />
        <button
          type="button"
          className={css.sendBtn}
          onClick={handleSend}
          disabled={!input.trim()}
        >
          Send
        </button>
      </div>
    </div>
  )
}
