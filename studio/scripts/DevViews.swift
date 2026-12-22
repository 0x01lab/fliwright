// Built with the SwiftSyntax libraries shipped in the selected Xcode toolchain.
import Foundation
import SwiftParser
import SwiftSyntax
import SwiftSyntaxBuilder

// Imported private helpers still exist in StudioApp. Give the replacement helpers
// their own names so calls resolve to the updated implementation.
final class HelperNames: SyntaxRewriter {
    var names = Set<String>()

    override func visit(_ node: DeclReferenceExprSyntax) -> ExprSyntax {
        if names.contains(node.baseName.text),
           node.parent?.as(MemberAccessExprSyntax.self).map({ $0.base?.trimmedDescription != "self" }) != true {
            return ExprSyntax(node.with(\.baseName, renamed(node.baseName)))
        }
        return super.visit(node)
    }

    func renamed(_ token: TokenSyntax) -> TokenSyntax {
        names.insert(token.text)
        return token.with(\.tokenKind, .identifier("studioDev_" + token.text))
    }
}

struct ViewSource {
    var baseline: String
    var instrumented: String
    var replacements: [String: String] = [:]
    var imports = ""

    init(_ path: String) throws {
        let source = try String(contentsOfFile: path, encoding: .utf8)
        let tree = Parser.parse(source: source)
        baseline = source
        instrumented = source
        guard !tree.hasError else { return }
        var normalized = tree
        var development = tree
        for index in tree.statements.indices {
            let item = tree.statements[index]
            if item.item.is(ImportDeclSyntax.self) { imports += item.description + "\n" }
            guard let view = item.item.as(StructDeclSyntax.self),
                  view.genericParameterClause == nil,
                  view.inheritanceClause?.inheritedTypes.contains(where: { $0.type.trimmedDescription == "View" }) == true,
                  !view.modifiers.contains(where: { $0.name.text == "private" }) else { continue }
            var shape = view
            var live = view
            let helpers = HelperNames()
            var methods = ""
            var hasBody = false
            for member in view.memberBlock.members.indices {
                let decl = view.memberBlock.members[member].decl
                if let property = decl.as(VariableDeclSyntax.self), property.bindings.count == 1,
                   let binding = property.bindings.first,
                   binding.typeAnnotation?.type.trimmedDescription == "some View",
                   binding.accessorBlock?.accessors.is(CodeBlockItemListSyntax.self) == true {
                    var stub = property
                    stub.bindings[stub.bindings.startIndex].accessorBlock = "{}"
                    shape.memberBlock.members[member].decl = DeclSyntax(stub)
                    if binding.pattern.trimmedDescription == "body" {
                        hasBody = true
                        let body = binding.accessorBlock!
                        live.memberBlock.members[member].decl = """

                            var body: some View { StudioDev.shared.render(self) { AnyView(studioOriginalBody) } }
                            @ViewBuilder private var studioOriginalBody: some View \(body)
                        """
                        methods += "\n@ViewBuilder var studioUpdatedBody: some View \(body)\n"
                    } else {
                        guard let identifier = binding.pattern.as(IdentifierPatternSyntax.self) else { continue }
                        var helper = property
                        let pattern = identifier.with(\.identifier, helpers.renamed(identifier.identifier))
                        helper.bindings[helper.bindings.startIndex].pattern = PatternSyntax(pattern)
                        methods += helper.description + "\n"
                    }
                } else if var function = decl.as(FunctionDeclSyntax.self),
                          function.signature.returnClause?.type.trimmedDescription == "some View" {
                    let helper = function.with(\.name, helpers.renamed(function.name))
                    methods += helper.description + "\n"
                    function.body = "{}"
                    shape.memberBlock.members[member].decl = DeclSyntax(function)
                }
            }
            guard hasBody else { continue }
            let name = view.name.text
            replacements[name] = helpers.rewrite(Parser.parse(source: "extension \(name) {\n\(methods)\n}\n")).description
            normalized.statements[index].item = .decl(DeclSyntax(shape))
            development.statements[index].item = .decl(DeclSyntax(live))
        }
        baseline = normalized.description
        instrumented = development.description
    }
}

let args = CommandLine.arguments
if args[1] == "prepare" {
    for path in args.dropFirst(2) {
        let view = try ViewSource(path)
        if !view.replacements.isEmpty { try view.instrumented.write(toFile: path, atomically: true, encoding: .utf8) }
    }
} else {
    var code = ""
    var calls = ""
    for index in stride(from: 2, to: args.count, by: 2) {
        let old = try ViewSource(args[index])
        let new = try ViewSource(args[index + 1])
        guard old.baseline == new.baseline else { exit(2) }
        let filename = URL(fileURLWithPath: args[index]).lastPathComponent
        code += "@_private(sourceFile: \"\(filename)\") import StudioApp\n" + new.imports
        for (name, implementation) in new.replacements where implementation != old.replacements[name] {
            code += implementation
            calls += "StudioDev.shared.install(\(name).self) { AnyView($0.studioUpdatedBody) }\n"
        }
    }
    guard !calls.isEmpty else { exit(2) }
    print(code + "\n@_cdecl(\"studioApply\") @MainActor public func studioApply() {\n" + calls + "}\n")
}
