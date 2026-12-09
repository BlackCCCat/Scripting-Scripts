import { Form, List, type CommonViewProps, type FormProps } from "scripting";

export function GroupedPage({ children, ...props }: FormProps & Pick<CommonViewProps,
  "navigationTitle" | "navigationTransition" | "navigationBarTitleDisplayMode" | "toolbar"
>) {
  return Device.isMac
    ? <Form {...props} formStyle="grouped" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>{children}</Form>
    : <List {...props} listStyle="insetGroup">{children}</List>;
}
