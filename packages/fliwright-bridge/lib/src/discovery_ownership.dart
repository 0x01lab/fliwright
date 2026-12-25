part of 'extensions/discovery.dart';

bool _isContent(Widget owner, Widget widget) => switch (owner) {
      NavigationDestination() =>
        identical(widget, owner.icon) || identical(widget, owner.selectedIcon),
      ButtonStyleButton() => identical(widget, owner.child),
      IconButton() =>
        identical(widget, owner.icon) || identical(widget, owner.selectedIcon),
      FloatingActionButton() => identical(widget, owner.child),
      InkResponse() => identical(widget, owner.child),
      Dismissible() => identical(widget, owner.child),
      ListTile() => identical(widget, owner.title) ||
          identical(widget, owner.subtitle) ||
          identical(widget, owner.leading) ||
          identical(widget, owner.trailing),
      _ => false,
    };

bool _isImplementation(Widget owner, Widget widget) {
  if (owner is TextField || owner is EditableText) {
    return widget is EditableText ||
        widget is Scrollable ||
        widget is RawGestureDetector ||
        widget is GestureDetector;
  }
  if (owner is IconButton && widget is ButtonStyleButton) return true;
  if (widget is! GestureDetector &&
      widget is! RawGestureDetector &&
      widget is! InkResponse) return false;
  return owner is NavigationDestination ||
      owner is ButtonStyleButton ||
      owner is IconButton ||
      owner is FloatingActionButton ||
      owner is ListTile ||
      owner is InkResponse ||
      owner is Switch ||
      owner is Checkbox ||
      owner is Slider ||
      owner is Dismissible;
}
