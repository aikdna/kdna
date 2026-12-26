"""Provider-ready LLM tool schemas and deterministic dispatcher for KDNA assets.

Exposes the two canonical consumer tools:
- `kdna_catalog`: inspect compact judgment catalog, overview, reading sections, and routing cues
- `kdna_read`: read selected judgments plus full R2 mandatory safety closure
"""
import copy
import json

from ._compact import pin_volatile_keys_to_tail
from ._sections import _fail, _is_nonempty_str

_CATALOG_SCHEMA = {
    'type': 'object',
    'properties': {
        'compact': {
            'type': 'boolean',
            'description': 'Return compact kdna.read.compact/1.2.0 projection (default true).',
        },
        'include_prompt': {
            'type': 'boolean',
            'description': 'Attach Reality > File formatted prompt text (default false).',
        },
    },
    'additionalProperties': False,
}

_READ_SCHEMA = {
    'type': 'object',
    'properties': {
        'judgment_ids': {
            'type': 'array',
            'items': {'type': 'string', 'minLength': 1},
            'description': 'Exact judgment IDs selected from kdna_catalog to read.',
        },
        'max_bytes': {
            'type': 'integer',
            'minimum': 1,
            'description': 'Optional UTF-8 JSON byte budget enforced via RFC-0005 safety-first degradation.',
        },
        'compact': {
            'type': 'boolean',
            'description': 'Return compact kdna.read.compact/1.2.0 projection (default true).',
        },
        'include_examples': {
            'type': 'boolean',
            'description': 'Inline examples for selected judgments (default false).',
        },
        'as_prompt': {
            'type': 'boolean',
            'description': 'Attach Reality > File formatted prompt text (default false).',
        },
    },
    'required': ['judgment_ids'],
    'additionalProperties': False,
}

_CANONICAL_TOOLS = (
    (
        'kdna_catalog',
        (
            'Inspect the compact judgment catalog, overview, reading sections, and routing cues '
            '(when, conflict, qualify, boundary, exception, misuse flags) of the loaded KDNA asset.'
        ),
        _CATALOG_SCHEMA,
    ),
    (
        'kdna_read',
        (
            'Read exact judgments from the loaded KDNA asset together with mandatory R2 closure '
            'brakes (conflict, qualify, support, required dependencies, boundaries, exceptions, and misuse).'
        ),
        _READ_SCHEMA,
    ),
)

_CATALOG_ALLOWED_KEYS = frozenset(('compact', 'include_prompt'))
_READ_ALLOWED_KEYS = frozenset(('judgment_ids', 'max_bytes', 'compact', 'include_examples', 'as_prompt'))


def get_openai_tools():
    """Return OpenAI function-calling tool definitions for `kdna_catalog` and `kdna_read`."""
    return [
        {
            'type': 'function',
            'function': {
                'name': name,
                'description': description,
                'parameters': copy.deepcopy(schema),
            },
        }
        for name, description, schema in _CANONICAL_TOOLS
    ]


def get_anthropic_tools():
    """Return Anthropic Messages API tool definitions for `kdna_catalog` and `kdna_read`."""
    return [
        {
            'name': name,
            'description': description,
            'input_schema': copy.deepcopy(schema),
        }
        for name, description, schema in _CANONICAL_TOOLS
    ]


def get_ollama_tools():
    """Return Ollama `/api/chat` tool definitions for `kdna_catalog` and `kdna_read`."""
    return get_openai_tools()


def _parse_arguments(arguments):
    if arguments is None:
        return {}
    if type(arguments) is str:
        text = arguments.strip()
        if not text:
            return {}
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as exc:
            _fail('TOOL_ARGUMENTS_INVALID', f'Malformed JSON tool arguments: {exc.msg}', stage='input')
        if type(parsed) is not dict:
            _fail('TOOL_ARGUMENTS_INVALID', 'JSON tool arguments must decode to an object', stage='input')
        return parsed
    if type(arguments) is dict:
        return dict(arguments)
    _fail('TOOL_ARGUMENTS_INVALID', 'Tool arguments must be a dict, JSON str, or None', stage='input')


def dispatch_tool_call(asset, name, arguments=None):
    """Deterministically dispatch a `kdna_catalog` or `kdna_read` tool call against `asset`."""
    if not (hasattr(asset, 'catalog') and hasattr(asset, 'select') and hasattr(asset, 'to_prompt')):
        _fail('READ_INPUT_INVALID', 'asset must be a loaded kdna.Asset instance', stage='input')
    if type(name) is not str or not name:
        _fail('TOOL_UNKNOWN', 'Tool name must be a non-empty string', stage='input')

    args = _parse_arguments(arguments)

    if name == 'kdna_catalog':
        unknown = set(args.keys()) - _CATALOG_ALLOWED_KEYS
        if unknown:
            _fail('TOOL_ARGUMENTS_INVALID', f'Unknown argument(s) for kdna_catalog: {sorted(unknown)}', stage='input')
        compact = args.get('compact', True)
        include_prompt = args.get('include_prompt', False)
        if type(compact) is not bool:
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_catalog.compact must be a boolean', stage='input')
        if type(include_prompt) is not bool:
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_catalog.include_prompt must be a boolean', stage='input')
        result = asset.catalog(compact=compact)
        if include_prompt:
            result['prompt'] = asset.to_prompt(result)
            pin_volatile_keys_to_tail(result)
        return result

    if name == 'kdna_read':
        unknown = set(args.keys()) - _READ_ALLOWED_KEYS
        if unknown:
            _fail('TOOL_ARGUMENTS_INVALID', f'Unknown argument(s) for kdna_read: {sorted(unknown)}', stage='input')
        if 'judgment_ids' not in args:
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_read requires judgment_ids', stage='input')
        jids = args['judgment_ids']
        if type(jids) is not list or any(not _is_nonempty_str(item) for item in jids):
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_read.judgment_ids must be a list of non-empty strings', stage='input')
        max_bytes = args.get('max_bytes')
        if max_bytes is not None and (type(max_bytes) is not int or max_bytes < 1):
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_read.max_bytes must be a positive integer', stage='input')
        compact = args.get('compact', True)
        include_examples = args.get('include_examples', False)
        as_prompt = args.get('as_prompt', False)
        if type(compact) is not bool:
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_read.compact must be a boolean', stage='input')
        if type(include_examples) is not bool:
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_read.include_examples must be a boolean', stage='input')
        if type(as_prompt) is not bool:
            _fail('TOOL_ARGUMENTS_INVALID', 'kdna_read.as_prompt must be a boolean', stage='input')

        result = asset.select(
            jids,
            max_bytes=max_bytes,
            compact=compact,
            include_examples=include_examples,
        )
        if as_prompt:
            result['prompt'] = asset.to_prompt(result)
            pin_volatile_keys_to_tail(result)
        return result

    _fail('TOOL_UNKNOWN', f'Unknown KDNA tool: {name!r}', stage='input')


__all__ = [
    'dispatch_tool_call',
    'get_anthropic_tools',
    'get_ollama_tools',
    'get_openai_tools',
]
