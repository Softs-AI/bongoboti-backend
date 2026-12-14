import { customSocketIo } from "..";

export const sendSocketNotification = ({
  title,
  message,
}: {
  title: string;
  message: string;
}) => {
  customSocketIo.emit("receiveNotification", {
    title: title ?? "Title",
    message: message ?? "Message",
  });
};
