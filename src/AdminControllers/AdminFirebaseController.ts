import { RequestHandler } from "express";
import FirebaseTokens, {
  FirebaseTokenType,
} from "../AdminModels/FirebaseModel";
import firebase from "../firebase/index";

export const registerDevice: RequestHandler = async (req, res) => {
  const { fcmToken } = req.body;

  try {
    let existingToken = await FirebaseTokens.findOne({ token: fcmToken });
    if (!existingToken) {
      const newToken = new FirebaseTokens({ token: fcmToken });
      await newToken.save();
    }
    res.status(200).send(`Token saved successfully ${fcmToken}`);
  } catch (error: any) {
    console.error("Failed to Store token:", error.message);

    res
      .status(500)
      .json({ message: "Failed to Store token", error: error.message });
  }
};
export const sendNotificationToAll = async (notification: any) => {
  const tokens = await FirebaseTokens.find({});
  const tokenList = tokens.map((t: FirebaseTokenType) => t.token);
  console.log(tokenList);

  const message = {
    tokens: tokenList,
    notification: {
      title: notification.title,
      body: notification.body,
    },
    data: {
      title: notification.title,
      body: notification.body,
      message: "lorem lorem",
    },
  };
  try {
    const response = await firebase.messaging().sendMulticast(message);
    console.log("Notification sent successfully:", response);
  } catch (error: any) {
    console.error("Failed to send notification:", error.message);
  }
};
export const sendNotificationToAllTest: RequestHandler = async (req, res) => {
  const tokens = await FirebaseTokens.find({});
  const tokenList = tokens.map((t: FirebaseTokenType) => t.token);
  console.log(tokenList);

  const message = {
    tokens: tokenList,
    notification: {
      title: "Your Title Here",
      body: "Your message body here",
    },
    data: {
      title: "Your Title Here",
      body: "Your message body here",
      message: "lorem lorem",
    },
  };
  try {
    const response = await firebase.messaging().sendMulticast(message);

    console.log("Notification sent successfully:", response);

    res
      .status(200)
      .json({
        message: "Notification sent successfully",
        response,
        tokens: tokenList,
      });
  } catch (error: any) {
    console.error("Failed to send notification:", error.message);

    res
      .status(500)
      .json({
        message: "Failed to send notification",
        error: error.message,
        tokens: tokenList,
      });
  }
};
