part of 'source_index.dart';

// Walk registrations from the router, not every GoRoute constructed in the
// workspace. A list can be reused under different parents, so detect cycles
// only on the current expansion stack.
class RouteIndex {
  RouteIndex(this.index);
  final Index index;
  final entries = <Json>[];
  final unresolved = <Json>[];
  final names = <String, Set<String>>{};
  final branches = <String, List<List<String?>>>{};
  final _stack = <AstNode>{};
  late String router;

  void collect() {
    // A standalone widget package can declare routes for a host app. Keep
    // those local hints separate from the host's registered page inventory.
    if (!index.instances.containsKey('GoRouter')) {
      for (final route in index.instances['GoRoute'] ?? const <Call>[]) {
        final location = string(route.args['path']);
        final builder = route.args['builder'] ?? route.args['pageBuilder'];
        if (location != null && builder != null) bindBuilder(builder, location);
      }
    }
    for (final root in index.instances['GoRouter'] ?? const <Call>[]) {
      router = index.path(root.node);
      walk(root.args['routes'] ?? root.node, '', []);
    }
  }

  void bindBuilder(Expression builder, String location) {
    final refs = References();
    builder.accept(refs);
    for (final symbol in refs.names) {
      index.routes.putIfAbsent(symbol, () => {}).add(location);
    }
  }

  void unknown(AstNode node) {
    unresolved.add(index.site(node, index.owner(node) ?? 'routes'));
  }

  String? string(Expression? expression) {
    if (expression == null) return null;
    final seen = <Expression>{};
    while (expression is Identifier && seen.add(expression)) {
      expression = index.resolve(expression);
    }
    return literal(expression);
  }

  void walk(AstNode node, String parent, List<String> conditions) {
    if (_stack.length >= 80 || !_stack.add(node)) {
      unknown(node);
      return;
    }
    try {
      if (node is ListLiteral) {
        for (final item in node.elements) {
          walk(item, parent, conditions);
        }
      } else if (node is SpreadElement) {
        walk(node.expression, parent, conditions);
      } else if (node is IfElement) {
        final test = node.expression.toSource();
        walk(node.thenElement, parent, [...conditions, test]);
        if (node.elseElement case final other?) {
          walk(other, parent, [...conditions, '!($test)']);
        }
      } else if (node is ForElement) {
        filteredList(node, parent, conditions);
      } else if (index.callsAt[node] case final call?) {
        switch (call.widget) {
          case 'GoRoute':
            register(call, parent, conditions);
          case 'StatefulShellRoute':
            shell(call, parent, conditions);
          case 'ShellRoute':
          case 'StatefulShellBranch':
            walk(call.args['routes'] ?? node, parent, conditions);
          default:
            unknown(node);
        }
      } else if (node is Expression && index.resolve(node) != null) {
        walk(index.resolve(node)!, parent, conditions);
      } else {
        unknown(node);
      }
    } finally {
      _stack.remove(node);
    }
  }

  // Support a route list filtered by a literal path exclusion. Other loop
  // bodies can transform the route and must remain unresolved.
  void filteredList(ForElement node, String parent, List<String> conditions) {
    final parts = node.forLoopParts;
    final body = node.body;
    if (parts is ForEachPartsWithDeclaration &&
        body is IfElement &&
        body.elseElement == null) {
      final variable = parts.loopVariable.name.lexeme;
      final list = index.resolve(parts.iterable);
      final test = body.expression;
      final check = test is BinaryExpression &&
              test.operator.lexeme == '&&' &&
              test.leftOperand.toSource() == '$variable is GoRoute'
          ? test.rightOperand
          : test;
      if (list is ListLiteral &&
          body.thenElement.toSource() == variable &&
          check is BinaryExpression &&
          check.operator.lexeme == '!=' &&
          check.leftOperand.toSource() == '$variable.path' &&
          string(check.rightOperand) != null) {
        for (final item in list.elements) {
          final call = index.callsAt[item];
          final location = string(call?.args['path']);
          if (call?.widget != 'GoRoute' || location == null) {
            unknown(item);
          } else if (location != string(check.rightOperand)) {
            walk(item, parent, conditions);
          }
        }
        return;
      }
    }
    unknown(node);
  }

  void register(Call call, String parent, List<String> conditions) {
    final segment = string(call.args['path']);
    final builder = call.args['builder'] ?? call.args['pageBuilder'];
    if (segment == null ||
        segment.isEmpty ||
        (parent.isEmpty && !segment.startsWith('/')) ||
        (builder == null && !call.args.containsKey('redirect'))) {
      unknown(call.node);
      return;
    }
    final location = segment.startsWith('/')
        ? segment
        : '${parent.replaceFirst(RegExp(r'/$'), '')}/$segment';
    final name = string(call.args['name']);
    entries.add({
      ...index.site(call.node, call.symbol),
      'router': router,
      'location': location,
      'kind': builder == null ? 'redirect' : 'page',
      'conditions': conditions,
      if (name != null) 'name': name,
    });
    if (name != null) names.putIfAbsent(name, () => {}).add(location);
    if (builder != null) bindBuilder(builder, location);
    if (call.args['routes'] case final children?)
      walk(children, location, conditions);
  }

  void shell(Call call, String parent, List<String> conditions) {
    final list = call.args['branches'];
    if (list is! ListLiteral) {
      unknown(call.node);
      return;
    }
    final locations = <String?>[];
    for (final branch in list.elements) {
      final start = entries.length;
      final errors = unresolved.length;
      walk(branch, parent, conditions);
      final initial = index.callsAt[branch]?.args['initialLocation'];
      final first = entries.elementAtOrNull(start);
      locations.add(initial != null
          ? string(initial)
          : first != null &&
                  first['kind'] == 'page' &&
                  errors == unresolved.length &&
                  (first['conditions'] as List).length == conditions.length
              ? first['location'] as String
              : null);
    }
    final builder = call.args['builder'] ?? call.args['pageBuilder'];
    if (builder == null ||
        list.elements.any(
            (item) => index.callsAt[item]?.widget != 'StatefulShellBranch'))
      return;
    final refs = References();
    builder.accept(refs);
    for (final name in refs.names) {
      branches.putIfAbsent(name, () => []).add(locations);
    }
  }
}
