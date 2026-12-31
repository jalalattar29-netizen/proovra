import React from "react";
import { Pressable, Text, View, StyleSheet } from "react-native";
import { colors, spacing, typography } from "@proovra/ui";
import { captureException } from "./sentry";

type Props = {
  children: React.ReactNode;
};

type State = {
  hasError: boolean;
};

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    captureException(error, { feature: "mobile_global_error" });
  }

  handleReset = () => {
    // Recover in place — no dead-end that requires killing the app (audit §I15).
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      const de = globalThis.__PROOVRA_LOCALE === "de";
      return (
        <View style={styles.container}>
          <Text style={styles.title}>{de ? "Ein Fehler ist aufgetreten" : "Something went wrong"}</Text>
          <Text style={styles.subtitle}>{de ? "Sie können es erneut versuchen, ohne die App neu zu öffnen." : "You can try again without reopening the app."}</Text>
          <Pressable
            onPress={this.handleReset}
            accessibilityRole="button"
            accessibilityLabel={de ? "Erneut versuchen" : "Try again"}
            style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          >
            <Text style={styles.buttonText}>{de ? "Erneut versuchen" : "Try again"}</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.xl,
    backgroundColor: colors.lightBg
  },
  title: {
    fontSize: typography.size.h3,
    color: colors.textDark,
    marginBottom: 8
  },
  subtitle: {
    fontSize: typography.size.body,
    color: "#64748b",
    textAlign: "center"
  },
  button: {
    marginTop: spacing.lg,
    minHeight: 44,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center"
  },
  buttonPressed: { opacity: 0.9 },
  buttonText: {
    fontSize: typography.size.body,
    color: colors.navy
  }
});
