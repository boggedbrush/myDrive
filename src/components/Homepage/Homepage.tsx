import Header from "../Header/Header";
import MainSection from "../MainSection/MainSection";
import Uploader from "../Uploader/Uploader";
import { useAppSelector } from "../../hooks/store";
import { SnackbarContainer } from "../ui/Snackbar";

const Homepage = () => {
  const showUploader = useAppSelector(
    (state) => state.uploader.uploads.length !== 0
  );

  return (
    <div className="drive-app">
      <Header />
      <MainSection />
      {showUploader && <Uploader />}
      <SnackbarContainer />
    </div>
  );
};

export default Homepage;
