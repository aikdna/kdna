"""Thin external subprocess bridge to `@aikdna/kdna-cli` (`create`, `lint`, `diff`).

Strictly delegates authoring, linting, and semantic diffing to the external CLI binary via
`subprocess.run(..., shell=False)` without reimplementing `draft.js` or `lint-core.js` in Python.
"""
import json
import os
import subprocess

from ._sections import KdnaError


class KdnaCliError(KdnaError):
    """Error raised when the external KDNA CLI bridge fails, times out, or cannot be located."""

    def __init__(self, code, message='', *, returncode=None, stdout='', stderr='', data=None, argv=None):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr
        self.data = data
        self.argv = list(argv) if argv is not None else None
        super().__init__(code, message, stage='cli')


def _validate_arg_str(value, label):
    try:
        text = os.fspath(value)
    except TypeError as exc:
        raise KdnaCliError('READ_INPUT_INVALID', f'{label} must be a str or os.PathLike') from exc
    if type(text) is not str or not text or '\x00' in text:
        raise KdnaCliError('READ_INPUT_INVALID', f'{label} must be a non-empty string without NUL bytes')
    return text


def _resolve_cli_prefix(cli_bin, node_bin):
    if isinstance(cli_bin, (list, tuple)):
        if not cli_bin:
            raise KdnaCliError('READ_INPUT_INVALID', 'cli_bin sequence must be non-empty')
        prefix = [_validate_arg_str(part, 'cli_bin') for part in cli_bin]
    else:
        prefix = [_validate_arg_str(cli_bin, 'cli_bin')]
    if node_bin is not None:
        prefix = [_validate_arg_str(node_bin, 'node_bin'), *prefix]
    return prefix


def _validate_extra_args(extra_args):
    if extra_args is None:
        return []
    if isinstance(extra_args, (str, bytes, bytearray, dict)) or not hasattr(extra_args, '__iter__'):
        raise KdnaCliError('READ_INPUT_INVALID', 'extra_args must be an iterable of strings')
    return [_validate_arg_str(item, 'extra_args') for item in extra_args]


def _run_cli(
    sub_args,
    *,
    cli_bin='kdna',
    node_bin=None,
    cwd=None,
    timeout=60,
    env=None,
    check=True,
    expect_json=True,
):
    if type(timeout) not in (int, float) or type(timeout) is bool or timeout <= 0:
        raise KdnaCliError('READ_INPUT_INVALID', 'timeout must be a positive number')
    if type(check) is not bool:
        raise KdnaCliError('READ_INPUT_INVALID', 'check must be a boolean')

    argv = [*_resolve_cli_prefix(cli_bin, node_bin), *sub_args]
    cwd_str = _validate_arg_str(cwd, 'cwd') if cwd is not None else None

    try:
        proc = subprocess.run(
            argv,
            shell=False,
            capture_output=True,
            text=True,
            check=False,
            cwd=cwd_str,
            timeout=timeout,
            env=env,
        )
    except FileNotFoundError as exc:
        raise KdnaCliError(
            'CLI_NOT_FOUND',
            f'External KDNA CLI binary not found: {argv[0]!r}',
            argv=argv,
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise KdnaCliError(
            'CLI_TIMEOUT',
            f'External KDNA CLI timed out after {timeout}s',
            stdout=exc.stdout if isinstance(exc.stdout, str) else '',
            stderr=exc.stderr if isinstance(exc.stderr, str) else '',
            argv=argv,
        ) from exc
    except OSError as exc:
        raise KdnaCliError('CLI_EXECUTION_FAILED', f'Failed to spawn KDNA CLI: {exc}', argv=argv) from exc

    parsed_data = None
    if expect_json and proc.stdout.strip():
        try:
            parsed_data = json.loads(proc.stdout)
        except json.JSONDecodeError as exc:
            if proc.returncode == 0:
                raise KdnaCliError(
                    'CLI_OUTPUT_INVALID',
                    f'KDNA CLI returned invalid JSON on stdout: {exc.msg}',
                    returncode=proc.returncode,
                    stdout=proc.stdout,
                    stderr=proc.stderr,
                    argv=argv,
                ) from exc

    result = {
        'ok': proc.returncode == 0,
        'returncode': proc.returncode,
        'argv': argv,
        'data': parsed_data,
        'stdout': proc.stdout,
        'stderr': proc.stderr,
    }
    if check and proc.returncode != 0:
        detail = proc.stderr.strip() or proc.stdout.strip() or f'exit code {proc.returncode}'
        raise KdnaCliError(
            'CLI_EXECUTION_FAILED',
            f'KDNA CLI exited with status {proc.returncode}: {detail}',
            returncode=proc.returncode,
            stdout=proc.stdout,
            stderr=proc.stderr,
            data=parsed_data,
            argv=argv,
        )
    return result


def create(
    source,
    output,
    *,
    draft=True,
    compression=None,
    checksums=True,
    allow_compressed_protected=False,
    format='json',
    cli_bin='kdna',
    node_bin=None,
    cwd=None,
    timeout=60,
    env=None,
    extra_args=None,
    check=True,
):
    """Invoke external `kdna create` to compile a draft or authored JSON into a 0.6.0 `.kdna` container."""
    src_str = _validate_arg_str(source, 'source')
    out_str = _validate_arg_str(output, 'output')
    if format not in ('json', 'human'):
        raise KdnaCliError('READ_INPUT_INVALID', "format must be 'json' or 'human'")

    args = ['create']
    if draft:
        args.extend(['--draft', src_str])
    else:
        args.append(src_str)
    args.extend(['--output', out_str, '--format', format])
    if compression is not None:
        if compression not in ('none', 'rfc0024-tier0', 'rfc0024-tier1'):
            raise KdnaCliError('READ_INPUT_INVALID', f'Unsupported compression mode: {compression!r}')
        args.extend(['--compression', compression])
    if checksums is False:
        args.append('--no-checksums')
    if allow_compressed_protected:
        args.append('--allow-compressed-protected')
    args.extend(_validate_extra_args(extra_args))

    return _run_cli(
        args,
        cli_bin=cli_bin,
        node_bin=node_bin,
        cwd=cwd,
        timeout=timeout,
        env=env,
        check=check,
        expect_json=(format == 'json'),
    )


def lint(
    target,
    *,
    format_only=False,
    closure=None,
    trace_check=False,
    allow_read=False,
    fail_on=None,
    format='json',
    cli_bin='kdna',
    node_bin=None,
    cwd=None,
    timeout=60,
    env=None,
    extra_args=None,
    check=True,
):
    """Invoke external `kdna lint` for three-tier container & craft checks."""
    target_str = _validate_arg_str(target, 'target')
    if format not in ('json', 'human'):
        raise KdnaCliError('READ_INPUT_INVALID', "format must be 'json' or 'human'")

    args = ['lint', target_str, '--format', format]
    if format_only:
        args.append('--format-only')
    if closure is True:
        args.append('--closure')
    elif closure is False:
        args.append('--no-closure')
    if trace_check:
        args.append('--trace-check')
    if allow_read:
        args.append('--allow-read')
    if fail_on is not None:
        if fail_on not in ('error', 'system', 'advisory'):
            raise KdnaCliError('READ_INPUT_INVALID', f'Invalid fail_on value: {fail_on!r}')
        args.extend(['--fail-on', fail_on])
    args.extend(_validate_extra_args(extra_args))

    return _run_cli(
        args,
        cli_bin=cli_bin,
        node_bin=node_bin,
        cwd=cwd,
        timeout=timeout,
        env=env,
        check=check,
        expect_json=(format == 'json'),
    )


def diff(
    left,
    right,
    *,
    verbose=False,
    format='json',
    cli_bin='kdna',
    node_bin=None,
    cwd=None,
    timeout=60,
    env=None,
    extra_args=None,
    check=True,
):
    """Invoke external `kdna diff` to semantically compare two `.kdna` containers."""
    left_str = _validate_arg_str(left, 'left')
    right_str = _validate_arg_str(right, 'right')
    if format not in ('json', 'human'):
        raise KdnaCliError('READ_INPUT_INVALID', "format must be 'json' or 'human'")

    args = ['diff', left_str, right_str, '--format', format]
    if verbose:
        args.append('--verbose')
    args.extend(_validate_extra_args(extra_args))

    return _run_cli(
        args,
        cli_bin=cli_bin,
        node_bin=node_bin,
        cwd=cwd,
        timeout=timeout,
        env=env,
        check=check,
        expect_json=(format == 'json'),
    )


__all__ = ['KdnaCliError', 'create', 'diff', 'lint']
