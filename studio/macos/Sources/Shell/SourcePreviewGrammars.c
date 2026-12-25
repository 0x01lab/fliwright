// CodeEditLanguages 0.1.20 references every parser in one switch. Its static
// archive stores each grammar in a separate object. Resolve unused entry points
// here so the linker can omit those tables. CodeLanguage.language accepts a
// null pointer for plain text, including unsupported embedded languages.
// Keep JS/JSX, TS/TSX, JSON, JSDoc, regex, HTML, CSS, SQL, Markdown, Dart and YAML.
#define OMIT_GRAMMAR(name) struct TSLanguage *tree_sitter_##name(void) { return 0; }

OMIT_GRAMMAR(agda)
OMIT_GRAMMAR(bash)
OMIT_GRAMMAR(c)
OMIT_GRAMMAR(c_sharp)
OMIT_GRAMMAR(cpp)
OMIT_GRAMMAR(dockerfile)
OMIT_GRAMMAR(elixir)
OMIT_GRAMMAR(go)
OMIT_GRAMMAR(gomod)
OMIT_GRAMMAR(haskell)
OMIT_GRAMMAR(java)
OMIT_GRAMMAR(julia)
OMIT_GRAMMAR(kotlin)
OMIT_GRAMMAR(lua)
OMIT_GRAMMAR(objc)
OMIT_GRAMMAR(ocaml)
OMIT_GRAMMAR(ocaml_interface)
OMIT_GRAMMAR(perl)
OMIT_GRAMMAR(php)
OMIT_GRAMMAR(python)
OMIT_GRAMMAR(ruby)
OMIT_GRAMMAR(rust)
OMIT_GRAMMAR(scala)
OMIT_GRAMMAR(swift)
OMIT_GRAMMAR(toml)
OMIT_GRAMMAR(verilog)
OMIT_GRAMMAR(zig)
