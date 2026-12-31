function bashBinding(tool, { preferBashOverPwsh = false } = {}) {
  const fields = tool.parameters.properties
  const variants = tool.output.schema.oneOf?.map(branch => branch.properties)
  const foreground = variants?.find(branch => branch?.kind?.const === 'foreground')
  if (fields?.command?.type !== 'string' || fields.timeoutMs?.type !== 'number' || !fields.timeoutMs.description) {
    return tool
  }
  if (!foreground?.exitCode || !foreground.stdout || !foreground.stderr || !foreground.sandbox) {
    return tool
  }
  if (!['background', 'promoted'].every(kind => variants.some(branch => branch?.kind?.const === kind && branch.jobId))) {
    return tool
  }

  const properties = {
    ...fields,
    command: {
      ...fields.command,
      description: "Non-blank Bash command. Keep inline commands short; use a single-quoted heredoc (<<'EOF') or a script file for multi-line or quote-heavy scripts. Launch can fail before the process starts.",
    },
    timeoutMs: {
      ...fields.timeoutMs,
      description: `${fields.timeoutMs.description} Must be positive. Preparation can time out before launch.`,
    },
  }
  if (fields.run_in_background) {
    properties.run_in_background = {
      ...fields.run_in_background,
      description: 'Default false. True requests a background job without a command timeout. Acceptance does not confirm process start.',
    }
  }

  const preference = preferBashOverPwsh ? ' Prefer bash over pwsh when both are available.' : ''
  return {
    ...tool,
    origin: tool,
    parameters: { ...tool.parameters, properties },
    description: tool.description + preference
      + ' For foreground, check sandbox.denied (stop) and sandbox.runnerFailed (inspect environment) if present.'
      + ' Check timedOut, aborted, stopped and signal before exitCode: null is unknown; nonzero is a command result, not a tool exception.'
      + ' Check stdout.text and stderr.text; use spillPath if truncated and available.'
      + ' For background or promoted results, track jobId instead of rerunning. Promotion ends the foreground wait, not the command.',
  }
}

export function projectCommandBinding(tool, options) {
  if (tool.name === 'bash') {
    return bashBinding(tool, options)
  }
  if (tool.name !== 'job_list' && tool.name !== 'job_output' && tool.name !== 'job_kill') {
    return tool
  }

  const schema = tool.output.schema
  const job = tool.name === 'job_list' ? schema.items : schema.properties?.job
  if (!job?.properties?.status?.enum?.includes('stopping')) {
    return tool
  }
  if (tool.name === 'job_list') {
    return {
      ...tool, origin: tool,
      description: 'List background jobs without consuming output. Pending: running or stopping. Terminal: completed, failed or killed.',
    }
  }

  const { parameters } = tool
  const fields = parameters.properties
  if (tool.name === 'job_output' && fields?.timeout_ms && schema.properties.text) {
    const timeout = {
      ...fields.timeout_ms,
      description: 'Positive milliseconds for wait: true. The host sets the default and caps the wait.',
    }
    return {
      ...tool, origin: tool,
      parameters: { ...parameters, properties: { ...fields, timeout_ms: timeout } },
      description: tool.description + ' This consumes output. Check job.status even for empty text; follow the same job_id while running or stopping.'
        + ' A completed job need not have exited with code zero.',
    }
  }
  if (tool.name === 'job_kill' && fields?.job_id && schema.properties.outcome) {
    return {
      ...tool, origin: tool,
      description: tool.description + ' The cancellation-requested outcome does not confirm termination. Check job.status; stopping is still pending.',
    }
  }
  return tool
}
