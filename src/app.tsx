import { isAxiosError } from "axios";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";
import store from "./store/configureStore";
import AppRouter from "./routers/AppRouter";
// Self-hosted fonts (SIL OFL 1.1): Figtree for display, Roboto for UI text.
import "@fontsource-variable/figtree/wght.css";
import "@fontsource-variable/roboto/wght.css";
// Order matters: Tailwind + tokens, then vendor CSS, then our SCSS overrides.
import "./styles/theme.css";
import "react-toastify/dist/ReactToastify.css";
import "./styles/styles.scss";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initTheme } from "./theme/theme";

initTheme();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A 4xx (missing folder, bad link) will not fix itself: fail at once.
      retry: (failureCount, error) => {
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status && status >= 400 && status < 500) return false;
        return failureCount < 3;
      },
    },
  },
});

const jsxWrapper = (
  <Provider store={store}>
    <QueryClientProvider client={queryClient}>
      <AppRouter />
    </QueryClientProvider>
  </Provider>
);

const root = ReactDOM.createRoot(document.getElementById("app")!);
root.render(jsxWrapper);
