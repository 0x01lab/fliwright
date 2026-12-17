// This process only parses source snapshots supplied on stdin. It has no app
// package configuration, build hooks, or access to a Flutter isolate.
import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:yaml/yaml.dart';

part 'source_routes.dart';

typedef Json = Map<String, Object?>;

const actions = {
  'onPressed': 'tap',
  'onTap': 'tap',
  'onDoubleTap': 'double-tap',
  'onLongPress': 'long-press',
  'onPanUpdate': 'drag',
  'onHorizontalDragUpdate': 'drag',
  'onVerticalDragUpdate': 'drag',
  'onChanged': 'toggle',
};

String? literal(Expression? value) =>
    value is SimpleStringLiteral ? value.value : null;

String? keyOf(Expression? expression) {
  final arguments = switch (expression) {
    MethodInvocation m when {'ValueKey', 'Key'}.contains(m.methodName.name) =>
      m.argumentList,
    InstanceCreationExpression c
        when {'ValueKey', 'Key'}.contains(c.constructorName.type.name.lexeme) =>
      c.argumentList,
    _ => null,
  };
  final value = arguments?.arguments.firstOrNull;
  if (value is IntegerLiteral) return 'int:${value.value}';
  if (value is StringInterpolation) {
    final parts = value.elements
        .map((e) => e is InterpolationString ? e.value : '*')
        .join();
    return parts.replaceAll('*', '').isEmpty ? null : parts;
  }
  final key = literal(value);
  if (key == null || key.isEmpty) return null;
  return RegExp('^(int|string|semantics):').hasMatch(key) ? 'string:$key' : key;
}

List<String> guards(AstNode node, [AstNode? boundary]) {
  final conditions = <String>[];
  for (var child = node;
      child != boundary && child.parent != null;
      child = child.parent!) {
    final parent = child.parent;
    final (test, yes, no) = switch (parent) {
      IfStatement s => (s.expression, s.thenStatement, s.elseStatement),
      IfElement s => (s.expression, s.thenElement, s.elseElement),
      ConditionalExpression s => (
          s.condition,
          s.thenExpression,
          s.elseExpression
        ),
      _ => (null, null, null),
    };
    if (test != null && (child == yes || child == no)) {
      conditions.add(child == yes ? test.toSource() : '!(${test.toSource()})');
    }
  }
  return conditions.reversed.toList();
}

bool directNavigation(FunctionBody body) {
  Expression? expression;
  if (body is ExpressionFunctionBody) {
    expression = body.expression;
  } else if (body is BlockFunctionBody && body.block.statements.length == 1) {
    expression = switch (body.block.statements.single) {
      ExpressionStatement statement => statement.expression,
      ReturnStatement statement => statement.expression,
      _ => null,
    };
  }
  if (expression is AwaitExpression) expression = expression.expression;
  if (expression is! MethodInvocation || expression.operator?.lexeme != '.') {
    return false;
  }
  final target = expression.target?.toSource();
  final method = expression.methodName.name;
  final arguments = expression.argumentList.arguments;
  if (arguments.lastOrNull is! SimpleStringLiteral) return false;
  if (target == 'Navigator') {
    return method == 'pushNamed' &&
        arguments.length == 2 &&
        arguments.first.toSource() == 'context';
  }
  return target == 'context' &&
      const {'push', 'go', 'pushNamed', 'goNamed'}.contains(method) &&
      arguments.length == 1;
}

class Effects extends RecursiveAstVisitor<void> {
  Effects(this.root, this.routes,
      {this.branchIndex, this.branchLocation, this.position});
  final AstNode root;
  final RouteIndex routes;
  final String? branchIndex;
  final String? branchLocation;
  final int? position;
  final fallthrough = <String>[];
  final results = <Json>[];

  // Descriptive only. A recognized method name does not establish that the
  // callback is safe, or that the receiver is the expected Flutter type.
  String? interaction(AstNode node) {
    if (node is! MethodInvocation) return null;
    final name = node.methodName.name;
    if (name == 'goBranch') return 'branch-switch';
    if (const {'pop', 'maybePop', 'popUntil'}.contains(name)) return 'back';
    if (const {'jumpToPage', 'animateToPage', 'nextPage', 'previousPage'}
        .contains(name)) return 'page-switch';
    if (name == 'setState' || name == 'notifyListeners') return 'state-update';
    final receiver = node.target;
    if (receiver is MethodInvocation && receiver.methodName.name == 'read') {
      final provider = receiver.argumentList.arguments.firstOrNull;
      if (provider is PrefixedIdentifier &&
              provider.identifier.name == 'notifier' ||
          provider is PropertyAccess &&
              provider.propertyName.name == 'notifier') {
        return 'notifier-call';
      }
    }
    if (node.target?.toSource() == 'HapticFeedback' ||
        name.endsWith('Haptic')) {
      return 'haptic';
    }
    return null;
  }

  void add(AstNode node, String kind, [String? route]) {
    results.add({
      'kind': kind,
      if (interaction(node) case final hint?) 'interaction': hint,
      'conditions': [...fallthrough, ...guards(node, root)],
      if (route != null) 'destinationHint': route
    });
  }

  void navigation(Expression route, bool named) {
    if (route is ConditionalExpression) {
      navigation(route.thenExpression, named);
      navigation(route.elseExpression, named);
      return;
    }
    final value = routes.string(route);
    final destinations = routes.names[value];
    final destination = named && value != null && !value.startsWith('/')
        ? destinations?.length == 1
            ? destinations!.single
            : null
        : value;
    add(route, destination == null ? 'unknown' : 'navigation', destination);
  }

  // A closure passed to a dialog builder or a future is not executed here.
  @override
  void visitFunctionExpression(FunctionExpression node) {}

  bool? selected(Expression test) {
    if (test is! BinaryExpression || branchIndex == null || position == null)
      return null;
    final operator = test.operator.lexeme;
    if (operator == '&&') {
      final left = selected(test.leftOperand);
      if (left == false) return false;
      return left == true ? selected(test.rightOperand) : null;
    }
    if (test.leftOperand.toSource() != branchIndex ||
        !{'==', '!='}.contains(operator)) return null;
    final right = test.rightOperand;
    final value = right is IntegerLiteral ? right : routes.index.resolve(right);
    if (value is! IntegerLiteral) return null;
    return (value.value == position) == (operator == '==');
  }

  @override
  void visitIfStatement(IfStatement node) {
    if (branchIndex == null) return super.visitIfStatement(node);
    final matches = selected(node.expression);
    if (matches != false) node.thenStatement.accept(this);
    if (matches != true) node.elseStatement?.accept(this);
  }

  @override
  void visitBlock(Block node) {
    if (branchIndex == null) return super.visitBlock(node);
    final start = fallthrough.length;
    for (final statement in node.statements) {
      statement.accept(this);
      if (statement is ReturnStatement) break;
      if (statement is! IfStatement || statement.elseStatement != null)
        continue;
      final body = statement.thenStatement;
      final last = body is Block ? body.statements.lastOrNull : body;
      if (last is! ReturnStatement) continue;
      final matches = selected(statement.expression);
      if (matches == true) break;
      if (matches == null)
        fallthrough.add('!(${statement.expression.toSource()})');
    }
    fallthrough.length = start;
  }

  @override
  void visitMethodInvocation(MethodInvocation node) {
    final name = node.methodName.name;
    final args =
        node.argumentList.arguments.where((a) => a is! NamedExpression);
    if (name == 'unawaited') {
      node.argumentList.accept(this);
    } else if (name == 'goBranch' &&
        branchLocation != null &&
        args.firstOrNull?.toSource() == branchIndex) {
      add(node, 'navigation', branchLocation);
    } else if (const {
      'goNamed',
      'replaceNamed',
      'pushNamed',
      'pushReplacementNamed',
      'pushNamedAndRemoveUntil',
      'go',
      'push',
      'replace'
    }.contains(name)) {
      final position = node.target?.toSource() == 'Navigator' ? 1 : 0;
      final route = args.elementAtOrNull(position);
      if (route != null) {
        navigation(route, name.contains('Named'));
      } else {
        add(node, 'unknown');
      }
    } else if (const {
      'showDialog',
      'showGeneralDialog',
      'showModalBottomSheet',
      'showCupertinoDialog'
    }.contains(name)) {
      add(node, 'dialog');
    } else if (name == 'showMenu') {
      add(node, 'menu');
    } else if (name == 'setState' || name == 'notifyListeners') {
      add(node, 'state-change');
    } else {
      add(node, 'unknown');
    }
  }

  @override
  void visitAssignmentExpression(AssignmentExpression node) =>
      add(node, 'state-change');
}

class References extends RecursiveAstVisitor<void> {
  final names = <String>{};
  final routes = <String>{};
  @override
  void visitMapLiteralEntry(MapLiteralEntry node) {
    final key = literal(node.key);
    if (key != null &&
        key.startsWith('/') &&
        node.value is FunctionExpression) {
      routes.add(key);
    }
    super.visitMapLiteralEntry(node);
  }

  @override
  void visitSimpleIdentifier(SimpleIdentifier node) => names.add(node.name);
  @override
  void visitNamedType(NamedType node) => names.add(node.name.lexeme);
}

class Call {
  Call(this.widget, this.node, this.args, this.owner, this.symbol);
  final String widget;
  final AstNode node;
  final Map<String, Expression> args;
  final String? owner;
  final String symbol;
}

class Index extends RecursiveAstVisitor<void> {
  final paths = <AstNode, String>{};
  final sources = <CompilationUnit, String>{};
  final calls = <Call>[];
  final callsAt = <AstNode, Call>{};
  final values = <String, List<Expression>>{};
  late final router = RouteIndex(this);
  final instances = <String, List<Call>>{};
  final symbols = <Json>[];
  final bodies = <String, List<FunctionBody>>{};
  final routes = <String, Set<String>>{};
  final incomplete = <String>[];

  String path(AstNode node) => paths[node.root]!;
  String? owner(AstNode node) =>
      node.thisOrAncestorOfType<ClassDeclaration>()?.namePart.typeName.lexeme;
  Json site(AstNode node, String symbol) {
    final unit = node.root as CompilationUnit;
    final location = unit.lineInfo.getLocation(node.offset);
    return {
      'path': path(node),
      'symbol': symbol,
      'line': location.lineNumber,
      'column': location.columnNumber
    };
  }

  void parse(String file, String source) {
    final result = parseString(content: source, throwIfDiagnostics: false);
    if (result.errors.isNotEmpty) incomplete.add(file);
    final unit = result.unit;
    paths[unit] = file;
    sources[unit] = source;
    for (final declaration in unit.declarations) {
      final name = switch (declaration) {
        ClassDeclaration c => c.namePart.typeName.lexeme,
        FunctionDeclaration f => f.name.lexeme,
        TopLevelVariableDeclaration v =>
          v.variables.variables.first.name.lexeme,
        _ => null,
      };
      if (name == null) continue;
      final refs = References();
      declaration.accept(refs);
      symbols.add({
        'path': file,
        'name': name,
        'body': declaration.toSource(),
        'routes': refs.routes.toList(),
        'references': refs.names.toList()..sort()
      });
    }
    unit.accept(this);
  }

  @override
  void visitVariableDeclaration(VariableDeclaration node) {
    final declaration = node.parent?.parent;
    final initial = node.initializer;
    if (initial != null &&
        (declaration is TopLevelVariableDeclaration ||
            declaration is FieldDeclaration && declaration.isStatic)) {
      final name = node.name.lexeme;
      final key =
          declaration is FieldDeclaration ? '${owner(node)}.$name' : name;
      values.putIfAbsent(key, () => []).add(initial);
    }
    super.visitVariableDeclaration(node);
  }

  Expression? resolve(Expression expression) {
    if (expression is Identifier) {
      final name = expression.toSource();
      final matches = values['${owner(expression)}.$name'] ?? values[name];
      if (matches == null) return null;
      final local =
          matches.where((candidate) => candidate.root == expression.root);
      if (local.length == 1) return local.single;
      if (matches.length == 1 && !name.startsWith('_')) return matches.single;
    }
    if (expression is MethodInvocation && expression.target == null) {
      final matches = bodies[expression.methodName.name];
      if (matches?.length != 1) return null;
      final body = matches!.single;
      if (body is ExpressionFunctionBody) return body.expression;
      if (body is BlockFunctionBody && body.block.statements.length == 1) {
        final statement = body.block.statements.single;
        if (statement is ReturnStatement) return statement.expression;
      }
    }
    return null;
  }

  @override
  void visitMethodDeclaration(MethodDeclaration node) {
    bodies
        .putIfAbsent('${owner(node)}.${node.name.lexeme}', () => [])
        .add(node.body);
    super.visitMethodDeclaration(node);
  }

  @override
  void visitFunctionDeclaration(FunctionDeclaration node) {
    if (node.parent is CompilationUnit) {
      bodies
          .putIfAbsent(node.name.lexeme, () => [])
          .add(node.functionExpression.body);
    }
    super.visitFunctionDeclaration(node);
  }

  @override
  void visitMapLiteralEntry(MapLiteralEntry node) {
    final key = literal(node.key);
    if (key != null &&
        key.startsWith('/') &&
        node.value is FunctionExpression) {
      final refs = References();
      node.value.accept(refs);
      for (final name in refs.names) {
        routes.putIfAbsent(name, () => {}).add(key);
      }
    }
    super.visitMapLiteralEntry(node);
  }

  @override
  void visitArgumentList(ArgumentList node) {
    final parent = node.parent;
    final widget = switch (parent) {
      InstanceCreationExpression c => c.constructorName.type.name.lexeme,
      MethodInvocation m
          when m.target is SimpleIdentifier &&
              (m.target as SimpleIdentifier).name == 'StatefulShellRoute' =>
        'StatefulShellRoute',
      MethodInvocation m => m.methodName.name,
      _ => null,
    };
    if (widget != null && RegExp(r'^[A-Z_]').hasMatch(widget)) {
      final args = {
        for (final arg in node.arguments.whereType<NamedExpression>())
          arg.name.label.name: arg.expression
      };
      final enclosing = owner(node);
      final function =
          node.thisOrAncestorOfType<FunctionDeclaration>()?.name.lexeme;
      final symbol = enclosing ?? function ?? '<top-level>';
      final call = Call(widget, parent!, args, enclosing, symbol);
      calls.add(call);
      callsAt[parent] = call;
      instances.putIfAbsent(widget, () => []).add(call);
      if (widget == 'Scaffold') {
        final key = keyOf(args['key']);
        if (key != null) {
          routes.putIfAbsent(symbol, () => {}).add('scaffold:$key');
        }
      }
    }
    super.visitArgumentList(node);
  }

  // A nullable callback is normally two branches. Only collapse it when the
  // entire indexed workspace constructs this widget with the field omitted,
  // null, or forwarded unchanged from an equally constrained State.widget.
  bool alwaysNull(ClassDeclaration owner, String field,
      {bool forwarded = false}) {
    final name = owner.namePart.typeName.lexeme;
    final body = owner.body;
    if (body is! BlockClassBody || incomplete.isNotEmpty) return false;
    final constructors = body.members.whereType<ConstructorDeclaration>();
    if (constructors.length != 1) return false;
    final constructor = constructors.single;
    if (constructor.name != null ||
        constructor.constKeyword == null ||
        constructor.initializers.isNotEmpty ||
        constructor.factoryKeyword != null ||
        constructor.body is! EmptyFunctionBody) return false;
    final fields = body.members.whereType<FieldDeclaration>().where((member) =>
        member.fields.isFinal &&
        !member.isStatic &&
        member.fields.type?.toSource() == 'VoidCallback?' &&
        member.fields.variables.length == 1 &&
        member.fields.variables.single.name.lexeme == field &&
        member.fields.variables.single.initializer == null);
    if (fields.length != 1 ||
        !constructor.parameters.parameters.any((p) =>
            p is DefaultFormalParameter &&
            p.isOptionalNamed &&
            p.parameter is FieldFormalParameter &&
            p.name?.lexeme == field &&
            p.defaultValue == null)) return false;
    final sites = instances[name];
    if (sites == null || sites.isEmpty) return false;
    final validUses = <Object>{
      owner.namePart.typeName,
      constructor.typeName?.token ?? constructor.beginToken
    };
    ClassDeclaration? parent;
    for (final site in sites) {
      final node = site.node;
      if (node is InstanceCreationExpression) {
        if (node.constructorName.name != null) return false;
        validUses.add(node.constructorName.type.name);
      } else if (node is MethodInvocation && node.target == null) {
        validUses.add(node.methodName.token);
      } else {
        return false;
      }
      final value = site.args[field];
      if (value == null || value is NullLiteral) continue;
      if (forwarded ||
          value is! PrefixedIdentifier ||
          value.toSource() != 'widget.$field') return false;
      final state = node.thisOrAncestorOfType<ClassDeclaration>();
      final base = state?.extendsClause?.superclass;
      final args = base?.typeArguments?.arguments;
      if (state == null ||
          !{'State', 'ConsumerState'}.contains(base?.name.lexeme) ||
          args == null ||
          args.length != 1) return false;
      final classes = (node.root as CompilationUnit)
          .declarations
          .whereType<ClassDeclaration>()
          .where((c) => c.namePart.typeName.lexeme == args.single.toSource());
      if (classes.length != 1 || (parent != null && parent != classes.single))
        return false;
      parent = classes.single;
      // A local variable, parameter or getter can shadow State.widget.
      for (var token = state.beginToken;
          token != state.endToken;
          token = token.next!) {
        if (token.lexeme == 'widget' && token.next?.lexeme != '.') return false;
      }
    }
    // Reject subclasses, constructor tear-offs, aliases, duplicate declarations
    // and other uses the syntax-only index cannot follow.
    for (final entry in sources.entries) {
      if (!entry.value.contains(name)) continue;
      for (var t = entry.key.beginToken; !t.isEof; t = t.next!) {
        if (t.lexeme != name || validUses.contains(t)) continue;
        if (entry.key == owner.root &&
            t.previous?.lexeme == '<' &&
            t.next?.lexeme == '>' &&
            {'State', 'ConsumerState'}.contains(t.previous?.previous?.lexeme))
          continue;
        return false;
      }
    }
    return parent == null || alwaysNull(parent, field, forwarded: true);
  }

  bool unshadowedField(SimpleIdentifier field) {
    final method = field.thisOrAncestorOfType<MethodDeclaration>();
    if (method == null || method.name.lexeme != 'build') return false;
    for (var t = method.beginToken; t != method.endToken; t = t.next!) {
      if (t.lexeme == field.name && t.next?.lexeme != '??') return false;
    }
    return true;
  }

  List<Json> outcomes(Expression expression, Call call,
      {({int position, String location})? branch}) {
    if (expression is ParenthesizedExpression)
      return outcomes(expression.expression, call, branch: branch);
    if (expression is BinaryExpression && expression.operator.lexeme == '??') {
      final left = expression.leftOperand;
      final fallback = expression.rightOperand;
      final owner = expression.thisOrAncestorOfType<ClassDeclaration>();
      if (branch == null &&
          left is SimpleIdentifier &&
          owner != null &&
          fallback is FunctionExpression &&
          directNavigation(fallback.body) &&
          expression.parent is NamedExpression &&
          unshadowedField(left) &&
          alwaysNull(owner, left.name)) {
        return outcomes(fallback, call);
      }
      return [
        for (final arm in [left, expression.rightOperand])
          for (final effect in outcomes(arm, call, branch: branch))
            {
              ...effect,
              'conditions': [
                '${left.toSource()} ${arm == left ? '!=' : '=='} null',
                ...effect['conditions'] as List<String>
              ]
            }
      ];
    }
    if (expression is ConditionalExpression) {
      return [
        for (final arm in [
          expression.thenExpression,
          expression.elseExpression
        ])
          for (final effect in outcomes(arm, call, branch: branch))
            {
              ...effect,
              'conditions': [
                ...guards(arm, expression),
                ...effect['conditions'] as List<String>
              ]
            }
      ];
    }
    AstNode? root;
    String? reference;
    if (expression is FunctionExpression) {
      root = expression.body;
    } else if (expression is SimpleIdentifier ||
        expression is PrefixedIdentifier ||
        expression is PropertyAccess) {
      reference = expression.toSource().replaceFirst(RegExp(r'^this\.'), '');
      final candidates =
          bodies['${call.owner}.$reference'] ?? bodies[reference];
      if (candidates?.length == 1) root = candidates!.single;
    }
    final direct = branch == null &&
        root is FunctionBody &&
        (expression is FunctionExpression ||
            (root.parent is MethodDeclaration &&
                root.thisOrAncestorOfType<ClassDeclaration>() ==
                    call.node.thisOrAncestorOfType<ClassDeclaration>())) &&
        directNavigation(root);
    String? branchIndex;
    if (branch != null && root is FunctionBody) {
      final parent = root.parent;
      final parameters = switch (parent) {
        FunctionExpression f => f.parameters,
        MethodDeclaration m => m.parameters,
        _ => null,
      };
      branchIndex = parameters?.parameters.firstOrNull?.name?.lexeme;
      // Follow a direct forwarding closure only when the selected index is
      // passed unchanged to a unique method on this widget.
      if (root is ExpressionFunctionBody &&
          root.expression is MethodInvocation) {
        final invocation = root.expression as MethodInvocation;
        final method = bodies['${call.owner}.${invocation.methodName.name}'];
        final position = invocation.argumentList.arguments
            .indexWhere((arg) => arg.toSource() == branchIndex);
        if (invocation.target == null &&
            method?.length == 1 &&
            position >= 0 &&
            method!.single.parent is MethodDeclaration) {
          root = method.single;
          branchIndex = (root.parent as MethodDeclaration)
              .parameters
              ?.parameters
              .elementAtOrNull(position)
              ?.name
              ?.lexeme;
        }
      }
    }
    final effects = <Json>[];
    if (root != null) {
      final visitor = Effects(root, router,
          branchIndex: branchIndex,
          branchLocation: branch?.location,
          position: branch?.position);
      root.accept(visitor);
      effects.addAll(visitor.results);
    }
    if (effects.isEmpty) {
      effects.add({'kind': 'unknown', 'conditions': <String>[]});
    }
    return [
      for (final effect in effects)
        {
          ...effect,
          if (direct && effect['kind'] == 'navigation')
            'directNavigation': true,
          if (reference != null) 'reference': reference,
          if (root != null) 'callback': site(root, reference ?? call.symbol)
        }
    ];
  }

  final candidates = <Json>[];
  void bind(Call call, String parameter, Expression expression, String action,
      List<String> conditions, List<Call> chain) {
    if (expression is NullLiteral) return;
    if (expression is ConditionalExpression &&
        (expression.thenExpression is NullLiteral ||
            expression.elseExpression is NullLiteral)) {
      final test = expression.condition.toSource();
      bind(call, parameter, expression.thenExpression, action,
          [...conditions, test], chain);
      bind(call, parameter, expression.elseExpression, action,
          [...conditions, '!($test)'], chain);
      return;
    }
    final ref =
        expression.toSource().replaceFirst(RegExp(r'^(widget|this)\.'), '');
    final parents = (instances[call.owner] ?? const <Call>[])
        .where((other) => other.args.containsKey(ref));
    if (parents.isNotEmpty && chain.length < 8) {
      for (final outer in parents) {
        if (!chain.contains(outer))
          bind(outer, ref, outer.args[ref]!, action,
              [...guards(outer.node), ...conditions], [...chain, outer]);
      }
      return;
    }
    final key =
        chain.reversed.map((c) => keyOf(c.args['key'])).nonNulls.firstOrNull;
    candidates.add({
      ...site(call.node, call.symbol),
      'widget': call.widget,
      'parameter': parameter,
      'arguments': call.args.keys.toList(),
      'action': action,
      if (key != null) 'key': key,
      'conditions': conditions,
      'bindings': [
        for (final c in chain) {...site(c.node, c.symbol), 'widget': c.widget}
      ],
      'branches': outcomes(expression, call),
    });
  }

  void destinations(Call bar) {
    final callback = bar.args['onDestinationSelected'];
    final list = bar.args['destinations'];
    if (callback == null || callback is NullLiteral || list is! ListLiteral)
      return;
    final superclass = bar.node
        .thisOrAncestorOfType<ClassDeclaration>()
        ?.extendsClause
        ?.superclass;
    final ownerWidget =
        superclass?.typeArguments?.arguments.firstOrNull?.toSource();
    final shells = router.branches[ownerWidget ?? bar.owner];
    final fixed = list.elements
        .every((item) => callsAt[item]?.widget == 'NavigationDestination');
    final locations = fixed &&
            shells?.length == 1 &&
            shells!.single.length == list.elements.length
        ? shells.single
        : null;
    for (final (position, element) in list.elements.indexed) {
      final destination = callsAt[element];
      if (destination == null || destination.widget != 'NavigationDestination')
        continue;
      final key = keyOf(destination.args['key']);
      final location = locations?[position];
      candidates.add({
        ...site(element, bar.symbol),
        'widget': destination.widget,
        'parameter': 'onDestinationSelected',
        'arguments': destination.args.keys.toList(),
        'action': 'tap',
        if (key != null) 'key': key,
        'conditions': guards(element),
        'bindings': [
          for (final c in [destination, bar])
            {...site(c.node, c.symbol), 'widget': c.widget}
        ],
        'branches': outcomes(callback, bar,
            branch: location == null
                ? null
                : (position: position, location: location)),
      });
    }
  }

  Json finish() {
    router.collect();
    for (final call in calls) {
      if (call.widget == 'NavigationBar') destinations(call);
      for (final entry in call.args.entries) {
        var action = actions[entry.key];
        if (action == null) continue;
        if (entry.key == 'onChanged') {
          if (call.widget.contains('TextField')) action = 'write';
          if (call.widget.contains('Slider')) action = 'adjust';
        }
        bind(call, entry.key, entry.value, action, guards(call.node), [call]);
      }
    }
    return {
      'routes': router.entries,
      'unresolvedRoutes': router.unresolved,
      'candidates': candidates,
      'symbols': [
        for (final s in symbols)
          {...s, 'surfaces': routes[s['name']]?.toList() ?? []}
      ],
      'incomplete': incomplete
    };
  }
}

Future<void> main() async {
  final input = jsonDecode(await stdin.transform(utf8.decoder).join());
  if (input is String) {
    final manifest = loadYaml(input) as Map?;
    stdout.write(jsonEncode(manifest?['workspace'] ?? []));
    return;
  }
  final snapshots = input as List;
  final results = [];
  for (final snapshot in snapshots.cast<Map<String, dynamic>>()) {
    final index = Index();
    snapshot.cast<String, String>().forEach(index.parse);
    results.add(index.finish());
  }
  stdout.write(jsonEncode(results));
}
