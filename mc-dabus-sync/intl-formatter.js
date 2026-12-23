exports.format = function format(extractedMessages) {
  return Object.keys(extractedMessages)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .reduce(
      (allMessages, messageId) => ({
        ...allMessages,
        [messageId]: extractedMessages[messageId].defaultMessage,
      }),
      {}
    );
};
