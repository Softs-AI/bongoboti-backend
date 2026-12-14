import History from "../AdminModels/HistoryLogsModel";

interface DataParams {
  userId: string;
  title: string;
  descriptions: string;
}
export const AddNewHistory = async (data: DataParams) => {
  try {
    const newHistory = new History({
      userDetails: data?.userId,
      title: data?.title,
      descriptions: data?.descriptions,
    });
    await newHistory.save();
  } catch (error) {
    console.log(error);
  }
};
